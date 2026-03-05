"""
Audit Export API — download change history and activity logs as CSV.
"""
import csv
import io
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from typing import Optional

from app.database import get_db
from app.models.models import ChangeRequest, LogEntry
from app.api.deps import get_current_user

router = APIRouter(prefix="/export", tags=["export"])


def _csv_response(rows: list, fieldnames: list, filename: str) -> StreamingResponse:
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=fieldnames, extrasaction="ignore")
    writer.writeheader()
    writer.writerows(rows)
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/changes.csv")
async def export_changes(
    thread_id: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    _=Depends(get_current_user),
):
    """Download all change requests as a CSV file."""
    query = select(ChangeRequest).order_by(ChangeRequest.created_at.desc())
    if thread_id:
        query = query.where(ChangeRequest.thread_id == thread_id)
    if status:
        query = query.where(ChangeRequest.status == status)
    result = await db.execute(query)
    changes = result.scalars().all()

    rows = []
    for c in changes:
        rows.append({
            "id": c.id,
            "thread_id": c.thread_id,
            "vm_name": c.vm_name or "",
            "vm_uuid": c.vm_uuid,
            "change_type": c.change_type,
            "status": c.status,
            "change_data": str(c.change_data),
            "validation_notes": (c.validation_notes or "").replace("\n", " "),
            "applied_result": c.applied_result or "",
            "created_at": c.created_at.isoformat() if c.created_at else "",
            "approved_at": c.approved_at.isoformat() if c.approved_at else "",
            "applied_at": c.applied_at.isoformat() if c.applied_at else "",
        })

    fields = ["id", "thread_id", "vm_name", "vm_uuid", "change_type", "status",
              "change_data", "validation_notes", "applied_result",
              "created_at", "approved_at", "applied_at"]
    filename = f"changes_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}.csv"
    return _csv_response(rows, fields, filename)


@router.get("/logs.csv")
async def export_logs(
    thread_id: Optional[str] = Query(None),
    agent: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    _=Depends(get_current_user),
):
    """Download activity log entries as a CSV file."""
    query = select(LogEntry).order_by(LogEntry.created_at.desc())
    if thread_id:
        query = query.where(LogEntry.thread_id == thread_id)
    if agent:
        query = query.where(LogEntry.agent == agent)
    result = await db.execute(query)
    logs = result.scalars().all()

    rows = [
        {
            "id": lg.id,
            "thread_id": lg.thread_id,
            "change_request_id": lg.change_request_id or "",
            "agent": lg.agent,
            "step": lg.step,
            "status": lg.status,
            "content": lg.content.replace("\n", " "),
            "created_at": lg.created_at.isoformat() if lg.created_at else "",
        }
        for lg in logs
    ]
    fields = ["id", "thread_id", "change_request_id", "agent", "step", "status", "content", "created_at"]
    filename = f"logs_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}.csv"
    return _csv_response(rows, fields, filename)
