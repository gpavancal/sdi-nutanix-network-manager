import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import settings
from app.database import init_db
from app.api import endpoints, threads, chat, vms
from app.api import schedules, insights, webhooks, export, settings as app_settings_api
from app.api import auth as auth_api, users as users_api
from app.api import infrastructure as infrastructure_api
from app.services import scheduler as svc_scheduler

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s - %(message)s")
logger = logging.getLogger(__name__)


# ── Security headers middleware ──────────────────────────────────────────────

class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
        return response


# ── Application lifespan ─────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting VM Manager API...")
    await init_db()
    logger.info("Database initialized.")

    # Start the task scheduler and restore persisted schedules
    svc_scheduler.start()
    await svc_scheduler.restore_schedules_from_db()

    # Register periodic VM inventory syncs for all active endpoints
    await svc_scheduler.restore_inventory_syncs_from_db()

    # Read insights scan interval from stored settings (fall back to 6h)
    from sqlalchemy import select
    from app.database import async_session_factory
    from app.models.models import AppSettings, User
    from app.services.auth import hash_password
    async with async_session_factory() as db:
        result = await db.execute(select(AppSettings).where(AppSettings.id == "global"))
        app_settings = result.scalar_one_or_none()
        interval = app_settings.insights_scan_interval_hours if app_settings else 6

        # Bootstrap default admin if no users exist
        user_count = await db.execute(select(User).limit(1))
        if not user_count.scalars().first():
            admin = User(
                username="admin",
                role="admin",
                auth_type="local",
                hashed_password=hash_password(settings.DEFAULT_ADMIN_PASSWORD),
                must_change_password=True,
            )
            db.add(admin)
            await db.commit()
            logger.info(
                "Default admin created — username: admin  password: %s  (change on first login)",
                settings.DEFAULT_ADMIN_PASSWORD,
            )
    svc_scheduler.register_insights_scan(interval_hours=interval)

    yield
    svc_scheduler.stop()
    logger.info("Shutting down VM Manager API.")


# ── FastAPI app ──────────────────────────────────────────────────────────────

app = FastAPI(
    title="SDI Nutanix VM Manager API",
    description="Nutanix VM Management Platform with AI Agents",
    version="1.0.0",
    lifespan=lifespan,
    # Disable docs in production by setting openapi_url=None when desired
)

# Security headers — applied to every response
app.add_middleware(SecurityHeadersMiddleware)

# CORS — internal app served via nginx; allow all origins so any IP/hostname works
_origins = settings.cors_origins_list
_allow_all = _origins == ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if _allow_all else _origins,
    allow_credentials=False if _allow_all else True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allow_headers=["*"] if _allow_all else ["Content-Type", "Authorization", "X-Requested-With", "Accept"],
)

app.include_router(auth_api.router, prefix="/api")
app.include_router(users_api.router, prefix="/api")
app.include_router(endpoints.router, prefix="/api")
app.include_router(threads.router, prefix="/api")
app.include_router(chat.router, prefix="/api")
app.include_router(vms.router, prefix="/api")
app.include_router(schedules.router, prefix="/api")
app.include_router(insights.router, prefix="/api")
app.include_router(webhooks.router, prefix="/api")
app.include_router(export.router, prefix="/api")
app.include_router(app_settings_api.router, prefix="/api")
app.include_router(infrastructure_api.router, prefix="/api")


@app.get("/api/health")
async def health():
    return {"status": "ok", "service": "SDI Nutanix VM Manager API"}
