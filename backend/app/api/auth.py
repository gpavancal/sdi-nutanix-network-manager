"""
Authentication API — login, current user, password change, AD config.
"""
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from typing import Optional
import asyncio
import logging

from app.database import get_db
from app.models.models import User, ADConfig
from app.schemas.schemas import (
    LoginResponse, UserResponse, ChangePasswordRequest,
    ADConfigResponse, ADConfigUpdate,
)
from app.services.auth import (
    authenticate_local, authenticate_ldap,
    create_access_token, hash_password, verify_password,
)
from app.api.deps import get_current_user, require_admin

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)


# ── Login ─────────────────────────────────────────────────────────────────────

@router.post("/login", response_model=LoginResponse)
async def login(
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: AsyncSession = Depends(get_db),
):
    """Authenticate with local credentials or Active Directory."""
    username = form_data.username.strip()
    password = form_data.password

    user = None

    # 1. Try local auth first
    user = await authenticate_local(username, password, db)

    # 2. If not found locally and AD is enabled, try LDAP
    if not user:
        ad_result = await db.execute(select(ADConfig).where(ADConfig.id == "global"))
        ad_config = ad_result.scalar_one_or_none()

        if ad_config and ad_config.enabled:
            ldap_info = await asyncio.get_event_loop().run_in_executor(
                None, authenticate_ldap, username, password, ad_config
            )
            if ldap_info:
                # Upsert LDAP user in local DB
                result = await db.execute(select(User).where(User.username == username))
                user = result.scalar_one_or_none()
                if not user:
                    user = User(
                        username=username,
                        full_name=ldap_info.get("full_name"),
                        email=ldap_info.get("email"),
                        role=ldap_info["role"],
                        auth_type="ldap",
                        is_active=True,
                    )
                    db.add(user)
                else:
                    # Sync role from AD on every login
                    user.role = ldap_info["role"]
                    user.full_name = ldap_info.get("full_name") or user.full_name
                    user.email = ldap_info.get("email") or user.email
                await db.commit()
                await db.refresh(user)

    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = create_access_token(user.id, user.role)
    return LoginResponse(
        access_token=token,
        token_type="bearer",
        user=UserResponse.model_validate(user),
    )


# ── Current user ──────────────────────────────────────────────────────────────

@router.get("/me", response_model=UserResponse)
async def me(current_user=Depends(get_current_user)):
    return current_user


# ── Change password ───────────────────────────────────────────────────────────

@router.post("/change-password")
async def change_password(
    body: ChangePasswordRequest,
    current_user=Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if current_user.auth_type == "ldap":
        raise HTTPException(status_code=400, detail="Password managed by Active Directory")

    if not verify_password(body.current_password, current_user.hashed_password or ""):
        raise HTTPException(status_code=400, detail="Current password is incorrect")

    if len(body.new_password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")

    current_user.hashed_password = hash_password(body.new_password)
    current_user.must_change_password = False
    await db.commit()
    return {"message": "Password changed successfully"}


# ── AD Config (admin only) ────────────────────────────────────────────────────

async def _get_or_create_ad_config(db: AsyncSession) -> ADConfig:
    result = await db.execute(select(ADConfig).where(ADConfig.id == "global"))
    cfg = result.scalar_one_or_none()
    if not cfg:
        cfg = ADConfig(id="global")
        db.add(cfg)
        await db.flush()
    return cfg


@router.get("/ad-config", response_model=ADConfigResponse)
async def get_ad_config(
    _=Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    cfg = await _get_or_create_ad_config(db)
    if db.new:  # commit only if a new record was created
        await db.commit()
    return cfg


@router.put("/ad-config", response_model=ADConfigResponse)
async def update_ad_config(
    body: ADConfigUpdate,
    _=Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    cfg = await _get_or_create_ad_config(db)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(cfg, k, v)
    await db.commit()
    await db.refresh(cfg)
    return cfg


@router.post("/ad-config/test")
async def test_ad_config(
    _=Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Test LDAP connectivity using the stored service account credentials."""
    cfg = await _get_or_create_ad_config(db)
    if not cfg.enabled or not cfg.server_url or not cfg.base_dn:
        raise HTTPException(status_code=400, detail="AD is not configured or not enabled")

    def _do_test():
        from ldap3 import Server, Connection, ALL, SIMPLE
        server = Server(cfg.server_url, get_info=ALL, connect_timeout=10)
        if cfg.bind_dn and cfg.bind_password:
            conn = Connection(server, user=cfg.bind_dn, password=cfg.bind_password,
                              authentication=SIMPLE, auto_bind=True)
        else:
            conn = Connection(server, auto_bind=True)
        conn.unbind()

    try:
        await asyncio.get_event_loop().run_in_executor(None, _do_test)
        return {"connected": True, "message": "LDAP connection successful"}
    except Exception as exc:
        return {"connected": False, "message": str(exc)}
