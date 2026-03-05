from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from typing import List

from app.database import get_db
from app.models.models import Thread, Message, LogEntry, ChangeRequest
from app.schemas.schemas import (
    ThreadCreate, ThreadUpdate, ThreadResponse,
    MessageResponse, LogEntryResponse, ChangeRequestResponse,
)
from app.api.deps import get_current_user, require_operator

router = APIRouter(prefix="/threads", tags=["threads"])


@router.get("", response_model=List[ThreadResponse])
async def list_threads(db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    result = await db.execute(
        select(Thread).order_by(Thread.created_at.desc())
    )
    return result.scalars().all()


@router.post("", response_model=ThreadResponse)
async def create_thread(data: ThreadCreate, db: AsyncSession = Depends(get_db), _=Depends(require_operator)):
    thread = Thread(**data.model_dump())
    db.add(thread)
    await db.commit()
    await db.refresh(thread)
    return thread


@router.get("/{thread_id}", response_model=ThreadResponse)
async def get_thread(thread_id: str, db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    result = await db.execute(select(Thread).where(Thread.id == thread_id))
    thread = result.scalar_one_or_none()
    if not thread:
        raise HTTPException(status_code=404, detail="Thread not found")
    return thread


@router.put("/{thread_id}", response_model=ThreadResponse)
async def update_thread(
    thread_id: str,
    data: ThreadUpdate,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_operator),
):
    result = await db.execute(select(Thread).where(Thread.id == thread_id))
    thread = result.scalar_one_or_none()
    if not thread:
        raise HTTPException(status_code=404, detail="Thread not found")
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(thread, k, v)
    await db.commit()
    await db.refresh(thread)
    return thread


@router.delete("/{thread_id}")
async def delete_thread(thread_id: str, db: AsyncSession = Depends(get_db), _=Depends(require_operator)):
    result = await db.execute(select(Thread).where(Thread.id == thread_id))
    thread = result.scalar_one_or_none()
    if not thread:
        raise HTTPException(status_code=404, detail="Thread not found")
    await db.delete(thread)
    await db.commit()
    return {"message": "Thread deleted"}


@router.get("/{thread_id}/messages", response_model=List[MessageResponse])
async def get_messages(thread_id: str, db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    result = await db.execute(
        select(Message)
        .where(Message.thread_id == thread_id)
        .order_by(Message.created_at)
    )
    return result.scalars().all()


@router.get("/{thread_id}/logs", response_model=List[LogEntryResponse])
async def get_logs(thread_id: str, db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    result = await db.execute(
        select(LogEntry)
        .where(LogEntry.thread_id == thread_id)
        .order_by(LogEntry.created_at.desc())
    )
    return result.scalars().all()


@router.get("/{thread_id}/changes", response_model=List[ChangeRequestResponse])
async def get_changes(thread_id: str, db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    result = await db.execute(
        select(ChangeRequest)
        .where(ChangeRequest.thread_id == thread_id)
        .order_by(ChangeRequest.created_at.desc())
    )
    return result.scalars().all()
