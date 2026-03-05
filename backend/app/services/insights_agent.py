"""
SDI Agent Proactive Insights Agent
Scans VM inventory and generates actionable insights without requiring
live Nutanix metrics — uses inventory data (CPU count, RAM, power state, NICs).
"""
import logging
from datetime import datetime, timezone
from typing import List, Dict, Any

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete

from app.models.models import VMInventory, Endpoint, Insight

logger = logging.getLogger(__name__)

# ── Rule definitions ────────────────────────────────────────────────────────

RULES = [
    {
        "type": "oversized_cpu",
        "severity": "warning",
        "check": lambda vm: (vm.num_vcpus * vm.num_sockets) > 32,
        "title": lambda vm: f"High vCPU allocation on {vm.vm_name}",
        "message": lambda vm: (
            f"{vm.vm_name} has {vm.num_vcpus * vm.num_sockets} vCPUs allocated. "
            "Large vCPU counts can cause CPU ready time and scheduling overhead."
        ),
        "recommendation": (
            "Review actual CPU utilisation. If utilisation is low, consider reducing "
            "vCPUs to improve performance and reduce cluster contention."
        ),
    },
    {
        "type": "oversized_memory",
        "severity": "warning",
        "check": lambda vm: vm.memory_mb > 65536,  # > 64 GB
        "title": lambda vm: f"Large memory allocation on {vm.vm_name}",
        "message": lambda vm: (
            f"{vm.vm_name} has {round(vm.memory_mb / 1024)} GB RAM allocated. "
            "Consider right-sizing if actual usage is significantly lower."
        ),
        "recommendation": (
            "Check guest OS memory usage (Task Manager / free -h). "
            "Reducing over-allocated memory frees resources for other VMs."
        ),
    },
    {
        "type": "powered_off",
        "severity": "info",
        "check": lambda vm: vm.power_state == "OFF",
        "title": lambda vm: f"{vm.vm_name} is powered off",
        "message": lambda vm: (
            f"{vm.vm_name} is currently powered off. "
            "Powered-off VMs still consume storage and appear in inventory."
        ),
        "recommendation": (
            "If this VM is no longer needed, consider archiving or deleting it. "
            "If it should be running, power it on via SDI Agent."
        ),
    },
    {
        "type": "no_ip",
        "severity": "info",
        "check": lambda vm: vm.power_state == "ON" and not vm.ip_addresses,
        "title": lambda vm: f"{vm.vm_name} has no IP address",
        "message": lambda vm: (
            f"{vm.vm_name} is powered on but has no IP address reported. "
            "This may indicate a missing or failed guest agent."
        ),
        "recommendation": (
            "Check that Nutanix Guest Tools (NGT) is installed and running on the VM. "
            "Also verify the VM has a NIC connected to an active network."
        ),
    },
    {
        "type": "high_disk_count",
        "severity": "info",
        "check": lambda vm: len(vm.disks or []) > 8,
        "title": lambda vm: f"{vm.vm_name} has many disks ({len(vm.disks or [])})",
        "message": lambda vm: (
            f"{vm.vm_name} has {len(vm.disks or [])} virtual disks. "
            "Many disks can complicate management and backup."
        ),
        "recommendation": (
            "Consider consolidating disks where possible. "
            "Backup policies may need updating for multi-disk VMs."
        ),
    },
    {
        "type": "single_vcpu",
        "severity": "info",
        "check": lambda vm: vm.num_vcpus == 1 and vm.num_sockets == 1 and vm.power_state == "ON",
        "title": lambda vm: f"{vm.vm_name} is running with a single vCPU",
        "message": lambda vm: (
            f"{vm.vm_name} has only 1 vCPU. If it runs multi-threaded workloads "
            "it may be CPU-constrained."
        ),
        "recommendation": (
            "Check CPU ready time and utilisation. Adding vCPUs can improve throughput "
            "for multi-threaded applications."
        ),
    },
]


async def scan_endpoint(endpoint: Endpoint, db: AsyncSession) -> int:
    """
    Scan all VMs for one endpoint and upsert insights.
    Returns the number of new insights created.
    """
    result = await db.execute(
        select(VMInventory).where(VMInventory.endpoint_id == endpoint.id)
    )
    vms: List[VMInventory] = result.scalars().all()

    if not vms:
        logger.info("insights_agent: no VMs for endpoint %s", endpoint.name)
        return 0

    # Remove old (non-dismissed) insights for this endpoint before re-scanning
    await db.execute(
        delete(Insight).where(
            Insight.endpoint_id == endpoint.id,
            Insight.dismissed == False,  # noqa: E712
        )
    )

    created = 0
    for vm in vms:
        for rule in RULES:
            try:
                if rule["check"](vm):
                    insight = Insight(
                        endpoint_id=endpoint.id,
                        vm_uuid=vm.vm_uuid,
                        vm_name=vm.vm_name,
                        insight_type=rule["type"],
                        severity=rule["severity"],
                        title=rule["title"](vm),
                        message=rule["message"](vm),
                        recommendation=rule["recommendation"],
                    )
                    db.add(insight)
                    created += 1
            except Exception as exc:
                logger.warning("insights_agent rule %s failed for %s: %s",
                               rule["type"], vm.vm_name, exc)

    await db.commit()
    logger.info("insights_agent: %d insights created for endpoint %s", created, endpoint.name)
    return created


async def scan_all_endpoints(db: AsyncSession) -> Dict[str, Any]:
    """Scan every endpoint and return a summary."""
    result = await db.execute(select(Endpoint).where(Endpoint.is_active == True))  # noqa: E712
    endpoints = result.scalars().all()
    total = 0
    for ep in endpoints:
        total += await scan_endpoint(ep, db)
    return {"endpoints_scanned": len(endpoints), "insights_created": total,
            "scanned_at": datetime.now(timezone.utc).isoformat()}
