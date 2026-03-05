"""
APScheduler integration for scheduled VM operations and periodic inventory syncs.
"""
import logging
from datetime import datetime, timezone

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

logger = logging.getLogger(__name__)

scheduler = AsyncIOScheduler(timezone="UTC")


def start():
    if not scheduler.running:
        scheduler.start()
        logger.info("APScheduler started")


def stop():
    if scheduler.running:
        scheduler.shutdown(wait=False)
        logger.info("APScheduler stopped")


# ── Scheduled VM operations ─────────────────────────────────────────────────

async def _run_schedule(schedule_id: str):
    """Execute a single scheduled VM operation and update its record."""
    from app.database import async_session_factory
    from app.models.models import Schedule, Endpoint
    from app.services.nutanix import make_nutanix_client
    from sqlalchemy import select

    async with async_session_factory() as db:
        result = await db.execute(select(Schedule).where(Schedule.id == schedule_id))
        sched = result.scalar_one_or_none()
        if not sched or not sched.enabled:
            return

        ep_result = await db.execute(select(Endpoint).where(Endpoint.id == sched.endpoint_id))
        endpoint = ep_result.scalar_one_or_none()
        if not endpoint:
            return

        try:
            client = make_nutanix_client(endpoint.url, endpoint.username, endpoint.password, endpoint.project)
            op = sched.operation

            if op == "reboot":
                client.reboot_vm(sched.vm_uuid)
            elif op == "shutdown":
                client.shutdown_vm(sched.vm_uuid)
            elif op == "power_on":
                client.power_on_vm(sched.vm_uuid)
            elif op == "snapshot":
                snap_name = (
                    f"{sched.snapshot_name_prefix or sched.vm_name or sched.vm_uuid}"
                    f"-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}"
                )
                client.create_snapshot(sched.vm_uuid, snap_name)

            sched.last_run_at = datetime.now(timezone.utc)
            sched.last_run_status = "success"
            sched.last_run_result = f"Operation '{op}' completed successfully."
            logger.info("Schedule %s executed: %s on %s", schedule_id, op, sched.vm_name)

        except Exception as exc:
            sched.last_run_at = datetime.now(timezone.utc)
            sched.last_run_status = "failed"
            sched.last_run_result = str(exc)
            logger.error("Schedule %s failed: %s", schedule_id, exc)

        await db.commit()


def register_schedule(schedule_id: str, cron_expr: str):
    """Add or replace a job for the given schedule."""
    job_id = f"sched_{schedule_id}"
    # Remove existing job if any
    if scheduler.get_job(job_id):
        scheduler.remove_job(job_id)

    parts = cron_expr.strip().split()
    if len(parts) != 5:
        raise ValueError(f"Invalid cron expression: {cron_expr!r} (need 5 fields)")

    minute, hour, day, month, day_of_week = parts
    trigger = CronTrigger(
        minute=minute, hour=hour, day=day,
        month=month, day_of_week=day_of_week, timezone="UTC",
    )
    scheduler.add_job(
        _run_schedule,
        trigger=trigger,
        args=[schedule_id],
        id=job_id,
        replace_existing=True,
    )
    logger.info("Registered schedule job %s cron=%s", job_id, cron_expr)


def unregister_schedule(schedule_id: str):
    job_id = f"sched_{schedule_id}"
    if scheduler.get_job(job_id):
        scheduler.remove_job(job_id)
        logger.info("Removed schedule job %s", job_id)


# ── Periodic SDI Agent insights scan ────────────────────────────────────────

async def _run_insights_scan():
    from app.database import async_session_factory
    from app.services.insights_agent import scan_all_endpoints
    async with async_session_factory() as db:
        summary = await scan_all_endpoints(db)
        logger.info("SDI Agent insights scan complete: %s", summary)


def register_insights_scan(interval_hours: int = 6):
    job_id = "aria_insights_scan"
    if scheduler.get_job(job_id):
        scheduler.remove_job(job_id)
    scheduler.add_job(
        _run_insights_scan,
        trigger=IntervalTrigger(hours=interval_hours),
        id=job_id,
        replace_existing=True,
    )
    logger.info("SDI Agent insights scan scheduled every %dh", interval_hours)


async def restore_schedules_from_db():
    """Re-register all enabled schedules on startup."""
    from app.database import async_session_factory
    from app.models.models import Schedule
    from sqlalchemy import select

    async with async_session_factory() as db:
        result = await db.execute(select(Schedule).where(Schedule.enabled == True))  # noqa: E712
        schedules = result.scalars().all()
        for s in schedules:
            try:
                register_schedule(s.id, s.cron_expr)
            except Exception as exc:
                logger.warning("Could not restore schedule %s: %s", s.id, exc)
        logger.info("Restored %d schedule(s) from database", len(schedules))


# ── Periodic VM inventory sync ───────────────────────────────────────────────

async def _sync_endpoint_inventory(endpoint_id: str):
    """Pull fresh VM inventory from Nutanix and update the database."""
    from app.database import async_session_factory
    from app.models.models import Endpoint, VMInventory
    from app.services.nutanix import make_nutanix_client, parse_vm_inventory
    from sqlalchemy import select, delete

    async with async_session_factory() as db:
        result = await db.execute(select(Endpoint).where(Endpoint.id == endpoint_id))
        endpoint = result.scalar_one_or_none()
        if not endpoint or not endpoint.is_active:
            return

        try:
            client = make_nutanix_client(
                endpoint.url, endpoint.username, endpoint.password, endpoint.project
            )
            vms = client.list_vms()
            await db.execute(delete(VMInventory).where(VMInventory.endpoint_id == endpoint_id))
            for entity in vms:
                vm_data = parse_vm_inventory(entity, endpoint_id)
                if vm_data.get("vm_uuid"):
                    db.add(VMInventory(**vm_data))
            await db.commit()
            logger.info("Inventory sync complete for endpoint %s: %d VMs", endpoint.name, len(vms))
        except Exception as exc:
            logger.error("Inventory sync failed for endpoint %s: %s", endpoint_id, exc)
            await db.rollback()


def register_inventory_sync(endpoint_id: str, interval_minutes: int):
    """Schedule (or reschedule) a periodic inventory sync for one endpoint."""
    job_id = f"inv_sync_{endpoint_id}"
    if scheduler.get_job(job_id):
        scheduler.remove_job(job_id)
    scheduler.add_job(
        _sync_endpoint_inventory,
        trigger=IntervalTrigger(minutes=max(1, interval_minutes)),
        args=[endpoint_id],
        id=job_id,
        replace_existing=True,
    )
    logger.info("Inventory sync scheduled for endpoint %s every %dm", endpoint_id, interval_minutes)


def unregister_inventory_sync(endpoint_id: str):
    job_id = f"inv_sync_{endpoint_id}"
    if scheduler.get_job(job_id):
        scheduler.remove_job(job_id)
        logger.info("Inventory sync removed for endpoint %s", endpoint_id)


async def restore_inventory_syncs_from_db():
    """Re-register inventory sync jobs for all active endpoints on startup."""
    from app.database import async_session_factory
    from app.models.models import Endpoint
    from sqlalchemy import select

    async with async_session_factory() as db:
        result = await db.execute(select(Endpoint).where(Endpoint.is_active == True))  # noqa: E712
        endpoints = result.scalars().all()
        for ep in endpoints:
            register_inventory_sync(ep.id, ep.sync_interval or 30)
        logger.info("Registered inventory sync for %d active endpoint(s)", len(endpoints))
