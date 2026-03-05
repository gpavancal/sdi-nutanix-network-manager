"""Webhook configuration API — manage Slack / Teams / generic notification hooks."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from typing import List

from app.database import get_db
from app.models.models import WebhookConfig
from app.schemas.schemas import WebhookCreate, WebhookUpdate, WebhookResponse
from app.api.deps import require_admin

router = APIRouter(prefix="/webhooks", tags=["webhooks"])

VALID_EVENTS = {"change_approved", "change_applied", "change_failed", "insight_critical"}
VALID_SCHEMES = {"http", "https"}


def _validate_webhook_url(url: str) -> None:
    """Reject non-HTTP(S) webhook URLs to prevent SSRF via other schemes."""
    from urllib.parse import urlparse
    parsed = urlparse(url)
    if parsed.scheme not in VALID_SCHEMES:
        raise HTTPException(
            status_code=422,
            detail=f"Webhook URL must use http or https scheme. Got: {parsed.scheme!r}",
        )
    if not parsed.netloc:
        raise HTTPException(status_code=422, detail="Webhook URL must include a hostname")


@router.get("", response_model=List[WebhookResponse])
async def list_webhooks(db: AsyncSession = Depends(get_db), _=Depends(require_admin)):
    result = await db.execute(select(WebhookConfig).order_by(WebhookConfig.created_at.desc()))
    return result.scalars().all()


@router.post("", response_model=WebhookResponse, status_code=201)
async def create_webhook(body: WebhookCreate, db: AsyncSession = Depends(get_db), _=Depends(require_admin)):
    _validate_webhook_url(body.url)
    invalid = set(body.events) - VALID_EVENTS
    if invalid:
        raise HTTPException(status_code=422, detail=f"Unknown events: {invalid}. Valid: {VALID_EVENTS}")
    wh = WebhookConfig(**body.model_dump())
    db.add(wh)
    await db.commit()
    await db.refresh(wh)
    return wh


@router.put("/{webhook_id}", response_model=WebhookResponse)
async def update_webhook(webhook_id: str, body: WebhookUpdate, db: AsyncSession = Depends(get_db), _=Depends(require_admin)):
    result = await db.execute(select(WebhookConfig).where(WebhookConfig.id == webhook_id))
    wh = result.scalar_one_or_none()
    if not wh:
        raise HTTPException(status_code=404, detail="Webhook not found")
    for field, value in body.model_dump(exclude_none=True).items():
        setattr(wh, field, value)
    await db.commit()
    await db.refresh(wh)
    return wh


@router.delete("/{webhook_id}", status_code=204)
async def delete_webhook(webhook_id: str, db: AsyncSession = Depends(get_db), _=Depends(require_admin)):
    result = await db.execute(select(WebhookConfig).where(WebhookConfig.id == webhook_id))
    wh = result.scalar_one_or_none()
    if not wh:
        raise HTTPException(status_code=404, detail="Webhook not found")
    await db.delete(wh)
    await db.commit()


@router.post("/{webhook_id}/test", status_code=200)
async def test_webhook(webhook_id: str, db: AsyncSession = Depends(get_db), _=Depends(require_admin)):
    """Send a test payload to verify the webhook URL is reachable."""
    result = await db.execute(select(WebhookConfig).where(WebhookConfig.id == webhook_id))
    wh = result.scalar_one_or_none()
    if not wh:
        raise HTTPException(status_code=404, detail="Webhook not found")
    from app.services.notifications import fire_webhooks
    test_wh = {
        "url": wh.url,
        "webhook_type": wh.webhook_type,
        "events": list(VALID_EVENTS),
        "enabled": True,
    }
    await fire_webhooks([test_wh], "change_applied", {
        "vm_name": "test-vm-01",
        "operation": "test",
        "message": "This is a test notification from SDI Nutanix VM Manager.",
    })
    return {"detail": "Test payload sent"}
