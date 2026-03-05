from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from typing import List
import logging

from app.database import get_db
from app.models.models import Endpoint, VMInventory, Threshold
from app.schemas.schemas import (
    EndpointCreate, EndpointUpdate, EndpointResponse,
    VMInventoryResponse, ThresholdCreate, ThresholdUpdate, ThresholdResponse,
)
from app.services.nutanix import make_nutanix_client
from app.services import scheduler as svc_scheduler
from app.services.scheduler import _sync_endpoint_inventory as sync_vms_for_endpoint
from app.api.deps import get_current_user, require_admin

router = APIRouter(prefix="/endpoints", tags=["endpoints"])
logger = logging.getLogger(__name__)


@router.get("", response_model=List[EndpointResponse])
async def list_endpoints(db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    result = await db.execute(select(Endpoint).order_by(Endpoint.created_at.desc()))
    return result.scalars().all()


@router.post("", response_model=EndpointResponse)
async def create_endpoint(
    data: EndpointCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_admin),
):
    endpoint = Endpoint(**data.model_dump())
    db.add(endpoint)
    await db.commit()
    await db.refresh(endpoint)
    # Initial sync + register recurring sync job
    background_tasks.add_task(sync_vms_for_endpoint, endpoint.id)
    if endpoint.is_active:
        svc_scheduler.register_inventory_sync(endpoint.id, endpoint.sync_interval or 30)
    return endpoint


@router.get("/{endpoint_id}", response_model=EndpointResponse)
async def get_endpoint(endpoint_id: str, db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    result = await db.execute(select(Endpoint).where(Endpoint.id == endpoint_id))
    endpoint = result.scalar_one_or_none()
    if not endpoint:
        raise HTTPException(status_code=404, detail="Endpoint not found")
    return endpoint


@router.put("/{endpoint_id}", response_model=EndpointResponse)
async def update_endpoint(
    endpoint_id: str,
    data: EndpointUpdate,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_admin),
):
    result = await db.execute(select(Endpoint).where(Endpoint.id == endpoint_id))
    endpoint = result.scalar_one_or_none()
    if not endpoint:
        raise HTTPException(status_code=404, detail="Endpoint not found")
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(endpoint, k, v)
    await db.commit()
    await db.refresh(endpoint)
    # Re-register or remove sync job based on active status / new interval
    if endpoint.is_active:
        svc_scheduler.register_inventory_sync(endpoint.id, endpoint.sync_interval or 30)
    else:
        svc_scheduler.unregister_inventory_sync(endpoint.id)
    return endpoint


@router.delete("/{endpoint_id}")
async def delete_endpoint(endpoint_id: str, db: AsyncSession = Depends(get_db), _=Depends(require_admin)):
    result = await db.execute(select(Endpoint).where(Endpoint.id == endpoint_id))
    endpoint = result.scalar_one_or_none()
    if not endpoint:
        raise HTTPException(status_code=404, detail="Endpoint not found")
    svc_scheduler.unregister_inventory_sync(endpoint_id)
    await db.delete(endpoint)
    await db.commit()
    return {"message": "Endpoint deleted"}


@router.post("/{endpoint_id}/sync")
async def trigger_sync(
    endpoint_id: str,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_admin),
):
    result = await db.execute(select(Endpoint).where(Endpoint.id == endpoint_id))
    endpoint = result.scalar_one_or_none()
    if not endpoint:
        raise HTTPException(status_code=404, detail="Endpoint not found")
    background_tasks.add_task(sync_vms_for_endpoint, endpoint_id)
    return {"message": "Sync started"}


@router.post("/{endpoint_id}/test")
async def test_endpoint(endpoint_id: str, db: AsyncSession = Depends(get_db), _=Depends(require_admin)):
    result = await db.execute(select(Endpoint).where(Endpoint.id == endpoint_id))
    endpoint = result.scalar_one_or_none()
    if not endpoint:
        raise HTTPException(status_code=404, detail="Endpoint not found")
    client = make_nutanix_client(endpoint.url, endpoint.username, endpoint.password)
    connected = client.test_connection()
    return {"connected": connected}


@router.get("/{endpoint_id}/vms", response_model=List[VMInventoryResponse])
async def list_vms(
    endpoint_id: str,
    project: str = None,
    search: str = None,
    db: AsyncSession = Depends(get_db),
    _=Depends(get_current_user),
):
    query = select(VMInventory).where(VMInventory.endpoint_id == endpoint_id)
    if project:
        query = query.where(VMInventory.project == project)
    if search:
        query = query.where(VMInventory.vm_name.ilike(f"%{search}%"))
    query = query.order_by(VMInventory.vm_name)
    result = await db.execute(query)
    return result.scalars().all()


# ─── Thresholds ────────────────────────────────────────────────────────────────

@router.get("/{endpoint_id}/thresholds", response_model=List[ThresholdResponse])
async def list_thresholds(endpoint_id: str, db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    result = await db.execute(
        select(Threshold).where(Threshold.endpoint_id == endpoint_id)
    )
    return result.scalars().all()


@router.post("/{endpoint_id}/thresholds", response_model=ThresholdResponse)
async def create_threshold(
    endpoint_id: str,
    data: ThresholdCreate,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_admin),
):
    # Upsert: if threshold for project exists, update it
    project = data.project or "__global__"
    result = await db.execute(
        select(Threshold).where(
            Threshold.endpoint_id == endpoint_id,
            Threshold.project == project,
        )
    )
    existing = result.scalar_one_or_none()
    if existing:
        existing.max_cpu_count = data.max_cpu_count
        existing.max_memory_gb = data.max_memory_gb
        existing.max_disk_gb = data.max_disk_gb
        await db.commit()
        await db.refresh(existing)
        return existing
    threshold = Threshold(
        endpoint_id=endpoint_id,
        project=project,
        max_cpu_count=data.max_cpu_count,
        max_memory_gb=data.max_memory_gb,
        max_disk_gb=data.max_disk_gb,
    )
    db.add(threshold)
    await db.commit()
    await db.refresh(threshold)
    return threshold


@router.put("/{endpoint_id}/thresholds/{threshold_id}", response_model=ThresholdResponse)
async def update_threshold(
    endpoint_id: str,
    threshold_id: str,
    data: ThresholdUpdate,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_admin),
):
    result = await db.execute(select(Threshold).where(Threshold.id == threshold_id))
    threshold = result.scalar_one_or_none()
    if not threshold:
        raise HTTPException(status_code=404, detail="Threshold not found")
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(threshold, k, v)
    await db.commit()
    await db.refresh(threshold)
    return threshold


@router.delete("/{endpoint_id}/thresholds/{threshold_id}")
async def delete_threshold(
    endpoint_id: str,
    threshold_id: str,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_admin),
):
    result = await db.execute(select(Threshold).where(Threshold.id == threshold_id))
    threshold = result.scalar_one_or_none()
    if not threshold:
        raise HTTPException(status_code=404, detail="Threshold not found")
    await db.delete(threshold)
    await db.commit()
    return {"message": "Threshold deleted"}
