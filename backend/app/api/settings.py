"""
App Settings API — manage global preferences: approval PIN, insights scan interval.
"""
from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from pydantic import BaseModel
from app.database import get_db
from app.models.models import AppSettings
from app.schemas.schemas import AppSettingsUpdate, AppSettingsResponse
from app.api.deps import require_admin, get_current_user


class PinVerifyRequest(BaseModel):
    pin: str

router = APIRouter(prefix="/settings", tags=["settings"])


async def _get_or_create(db: AsyncSession) -> AppSettings:
    result = await db.execute(select(AppSettings).where(AppSettings.id == "global"))
    s = result.scalar_one_or_none()
    if not s:
        s = AppSettings(id="global")
        db.add(s)
        await db.flush()
    return s


@router.get("", response_model=AppSettingsResponse)
async def get_settings(db: AsyncSession = Depends(get_db), _=Depends(require_admin)):
    s = await _get_or_create(db)
    return AppSettingsResponse(
        require_pin_for_apply=s.require_pin_for_apply,
        has_pin=bool(s.approval_pin_hash),
        insights_scan_interval_hours=s.insights_scan_interval_hours or 6,
    )


@router.put("", response_model=AppSettingsResponse)
async def update_settings(body: AppSettingsUpdate, db: AsyncSession = Depends(get_db), _=Depends(require_admin)):
    s = await _get_or_create(db)

    if body.require_pin_for_apply is not None:
        s.require_pin_for_apply = body.require_pin_for_apply

    if body.clear_pin:
        s.approval_pin_hash = None

    if body.approval_pin:
        from passlib.hash import bcrypt
        s.approval_pin_hash = bcrypt.hash(body.approval_pin)

    if body.insights_scan_interval_hours is not None:
        s.insights_scan_interval_hours = body.insights_scan_interval_hours
        # Re-register the insights scan job with the new interval
        from app.services.scheduler import register_insights_scan
        register_insights_scan(body.insights_scan_interval_hours)

    await db.commit()
    await db.refresh(s)
    return AppSettingsResponse(
        require_pin_for_apply=s.require_pin_for_apply,
        has_pin=bool(s.approval_pin_hash),
        insights_scan_interval_hours=s.insights_scan_interval_hours or 6,
    )


@router.post("/verify-pin")
async def verify_pin(body: PinVerifyRequest, db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    """Returns {valid: bool} — used by the frontend approval dialog."""
    s = await _get_or_create(db)
    if not s.approval_pin_hash:
        return {"valid": True}   # no PIN configured
    from passlib.hash import bcrypt
    return {"valid": bcrypt.verify(body.pin, s.approval_pin_hash)}
