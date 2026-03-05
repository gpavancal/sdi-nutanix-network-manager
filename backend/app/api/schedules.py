"""
Scheduled Operations API — CRUD for scheduled VM operations (reboot, shutdown, snapshot…).
Uses APScheduler under the hood; all job registration is managed automatically.
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from typing import List

from app.database import get_db
from app.models.models import Schedule
from app.schemas.schemas import ScheduleCreate, ScheduleUpdate, ScheduleResponse
from app.services import scheduler as svc_scheduler
from app.api.deps import get_current_user, require_operator

router = APIRouter(prefix="/schedules", tags=["schedules"])


@router.get("", response_model=List[ScheduleResponse])
async def list_schedules(db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    result = await db.execute(select(Schedule).order_by(Schedule.created_at.desc()))
    return result.scalars().all()


@router.post("", response_model=ScheduleResponse, status_code=201)
async def create_schedule(body: ScheduleCreate, db: AsyncSession = Depends(get_db), _=Depends(require_operator)):
    # Validate cron expression
    parts = body.cron_expr.strip().split()
    if len(parts) != 5:
        raise HTTPException(status_code=422, detail="cron_expr must have 5 fields (min hour day month weekday)")

    sched = Schedule(**body.model_dump())
    db.add(sched)
    await db.flush()
    await db.refresh(sched)

    if sched.enabled:
        try:
            svc_scheduler.register_schedule(sched.id, sched.cron_expr)
        except Exception as exc:
            raise HTTPException(status_code=422, detail=f"Invalid cron expression: {exc}") from exc

    await db.commit()
    return sched


@router.get("/{schedule_id}", response_model=ScheduleResponse)
async def get_schedule(schedule_id: str, db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    result = await db.execute(select(Schedule).where(Schedule.id == schedule_id))
    sched = result.scalar_one_or_none()
    if not sched:
        raise HTTPException(status_code=404, detail="Schedule not found")
    return sched


@router.put("/{schedule_id}", response_model=ScheduleResponse)
async def update_schedule(schedule_id: str, body: ScheduleUpdate, db: AsyncSession = Depends(get_db), _=Depends(require_operator)):
    result = await db.execute(select(Schedule).where(Schedule.id == schedule_id))
    sched = result.scalar_one_or_none()
    if not sched:
        raise HTTPException(status_code=404, detail="Schedule not found")

    for field, value in body.model_dump(exclude_none=True).items():
        setattr(sched, field, value)

    # Re-register if cron or enabled changed
    if sched.enabled and sched.cron_expr:
        try:
            svc_scheduler.register_schedule(sched.id, sched.cron_expr)
        except Exception as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    else:
        svc_scheduler.unregister_schedule(sched.id)

    await db.commit()
    await db.refresh(sched)
    return sched


@router.delete("/{schedule_id}", status_code=204)
async def delete_schedule(schedule_id: str, db: AsyncSession = Depends(get_db), _=Depends(require_operator)):
    result = await db.execute(select(Schedule).where(Schedule.id == schedule_id))
    sched = result.scalar_one_or_none()
    if not sched:
        raise HTTPException(status_code=404, detail="Schedule not found")
    svc_scheduler.unregister_schedule(sched.id)
    await db.delete(sched)
    await db.commit()


@router.post("/{schedule_id}/run-now", status_code=202)
async def run_schedule_now(schedule_id: str, db: AsyncSession = Depends(get_db), _=Depends(require_operator)):
    """Trigger a schedule immediately (outside its normal cron window)."""
    result = await db.execute(select(Schedule).where(Schedule.id == schedule_id))
    sched = result.scalar_one_or_none()
    if not sched:
        raise HTTPException(status_code=404, detail="Schedule not found")
    # Fire async without awaiting — runs in the background
    import asyncio
    asyncio.create_task(svc_scheduler._run_schedule(schedule_id))
    return {"detail": "Schedule triggered"}
