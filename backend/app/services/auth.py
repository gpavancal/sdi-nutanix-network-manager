"""
Authentication service — JWT tokens, password hashing, local + LDAP auth.
"""
import logging
from datetime import datetime, timedelta, timezone
from typing import Optional, Dict, Any

import bcrypt as _bcrypt
from jose import JWTError, jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings

logger = logging.getLogger(__name__)

ALGORITHM = "HS256"


# ── Password helpers ──────────────────────────────────────────────────────────

def hash_password(plain: str) -> str:
    return _bcrypt.hashpw(plain.encode(), _bcrypt.gensalt()).decode()


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return _bcrypt.checkpw(plain.encode(), hashed.encode())
    except Exception:
        return False


# ── JWT helpers ───────────────────────────────────────────────────────────────

def create_access_token(user_id: str, role: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(hours=settings.JWT_EXPIRE_HOURS)
    payload = {"sub": user_id, "role": role, "exp": expire}
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=ALGORITHM)


def decode_access_token(token: str) -> Dict[str, Any]:
    """Decode and validate JWT. Raises JWTError on failure."""
    return jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])


# ── Local authentication ──────────────────────────────────────────────────────

async def authenticate_local(username: str, password: str, db: AsyncSession):
    """Return User if credentials valid, else None."""
    from app.models.models import User
    result = await db.execute(select(User).where(User.username == username, User.auth_type == "local"))
    user = result.scalar_one_or_none()
    if not user or not user.hashed_password:
        return None
    if not user.is_active:
        return None
    if not verify_password(password, user.hashed_password):
        return None
    return user


# ── LDAP / Active Directory authentication ────────────────────────────────────

def authenticate_ldap(
    username: str,
    password: str,
    ad_config,
) -> Optional[Dict[str, Any]]:
    """
    Attempt LDAP bind with user credentials.
    Returns dict with {full_name, email, role} on success, None on failure.
    ad_config is an ADConfig ORM instance.
    """
    try:
        from ldap3 import Server, Connection, ALL, SIMPLE, SUBTREE
        from ldap3.core.exceptions import LDAPException
    except ImportError:
        logger.error("ldap3 package not installed — cannot authenticate via LDAP")
        return None

    if not ad_config or not ad_config.enabled or not ad_config.server_url or not ad_config.base_dn:
        return None

    try:
        server = Server(ad_config.server_url, get_info=ALL, connect_timeout=10)

        # Build the user DN to bind with — try sAMAccountName@domain pattern first,
        # then fall back to searching with a service account if bind_dn is configured.
        search_filter_template = ad_config.user_search_filter or "(sAMAccountName={username})"
        search_filter = search_filter_template.replace("{username}", username)

        user_dn = None
        full_name = username
        email = None
        member_of = []

        if ad_config.bind_dn and ad_config.bind_password:
            # Use service account to find the user's DN first
            with Connection(
                server,
                user=ad_config.bind_dn,
                password=ad_config.bind_password,
                authentication=SIMPLE,
                auto_bind=True,
            ) as svc_conn:
                svc_conn.search(
                    search_base=ad_config.base_dn,
                    search_filter=search_filter,
                    search_scope=SUBTREE,
                    attributes=["distinguishedName", "cn", "mail", "memberOf"],
                )
                if not svc_conn.entries:
                    logger.info("LDAP: user '%s' not found in directory", username)
                    return None
                entry = svc_conn.entries[0]
                user_dn = str(entry.distinguishedName)
                full_name = str(entry.cn) if entry.cn else username
                email = str(entry.mail) if entry.mail else None
                member_of = [str(g) for g in entry.memberOf] if entry.memberOf else []
        else:
            # Try UPN-style bind: username@domain (extracted from base_dn)
            domain_parts = [p.split("=")[1] for p in ad_config.base_dn.split(",") if p.upper().startswith("DC=")]
            domain = ".".join(domain_parts)
            user_dn = f"{username}@{domain}"

        # Now bind as the user to verify their password
        with Connection(
            server,
            user=user_dn,
            password=password,
            authentication=SIMPLE,
            auto_bind=True,
        ) as user_conn:
            if not user_conn.bound:
                return None

            # If we didn't get memberOf from service account search, query now
            if not member_of and ad_config.bind_dn:
                pass  # already fetched above
            elif not member_of:
                user_conn.search(
                    search_base=ad_config.base_dn,
                    search_filter=search_filter,
                    search_scope=SUBTREE,
                    attributes=["cn", "mail", "memberOf"],
                )
                if user_conn.entries:
                    entry = user_conn.entries[0]
                    full_name = str(entry.cn) if entry.cn else username
                    email = str(entry.mail) if entry.mail else None
                    member_of = [str(g) for g in entry.memberOf] if entry.memberOf else []

        # Resolve role from group membership
        role = _resolve_ldap_role(member_of, ad_config)
        logger.info("LDAP auth success: user=%s role=%s", username, role)
        return {"full_name": full_name, "email": email, "role": role}

    except Exception as exc:
        logger.warning("LDAP auth failed for '%s': %s", username, exc)
        return None


def _resolve_ldap_role(member_of: list, ad_config) -> str:
    """Map AD group membership to app role. Priority: admin > operator > viewer."""
    member_lower = [g.lower() for g in member_of]

    if ad_config.admin_group_dn and ad_config.admin_group_dn.lower() in member_lower:
        return "admin"
    if ad_config.operator_group_dn and ad_config.operator_group_dn.lower() in member_lower:
        return "operator"
    if ad_config.viewer_group_dn and ad_config.viewer_group_dn.lower() in member_lower:
        return "viewer"
    return ad_config.default_role or "viewer"
