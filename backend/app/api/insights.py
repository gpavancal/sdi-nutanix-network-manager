"""
SDI Agent Insights API — list, dismiss, and trigger insight scans.
"""
from fastapi import APIRouter, Depends, HTTPException, Query, BackgroundTasks
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from typing import List, Optional
from pydantic import BaseModel

from app.database import get_db
from app.models.models import Insight, Endpoint, VMInventory
from app.schemas.schemas import InsightResponse
from app.services.insights_agent import scan_all_endpoints, scan_endpoint
from app.api.deps import get_current_user, require_operator

router = APIRouter(prefix="/insights", tags=["insights"])


@router.get("", response_model=List[InsightResponse])
async def list_insights(
    endpoint_id: Optional[str] = Query(None),
    severity: Optional[str] = Query(None),
    dismissed: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    _=Depends(get_current_user),
):
    query = select(Insight).where(Insight.dismissed == dismissed)
    if endpoint_id:
        query = query.where(Insight.endpoint_id == endpoint_id)
    if severity:
        query = query.where(Insight.severity == severity)
    query = query.order_by(Insight.severity.desc(), Insight.created_at.desc())
    result = await db.execute(query)
    return result.scalars().all()


@router.get("/count")
async def count_insights(db: AsyncSession = Depends(get_db), _=Depends(get_current_user)):
    """Quick endpoint for the sidebar badge."""
    result = await db.execute(
        select(func.count(Insight.id)).where(Insight.dismissed == False)  # noqa: E712
    )
    return {"total": result.scalar() or 0}


@router.post("/{insight_id}/dismiss", response_model=InsightResponse)
async def dismiss_insight(insight_id: str, db: AsyncSession = Depends(get_db), _=Depends(require_operator)):
    result = await db.execute(select(Insight).where(Insight.id == insight_id))
    insight = result.scalar_one_or_none()
    if not insight:
        raise HTTPException(status_code=404, detail="Insight not found")
    insight.dismissed = True
    await db.commit()
    await db.refresh(insight)
    return insight


@router.post("/scan", status_code=202)
async def trigger_scan(
    background_tasks: BackgroundTasks,
    endpoint_id: Optional[str] = Query(None, description="Scan specific endpoint or all if omitted"),
    db: AsyncSession = Depends(get_db),
    _=Depends(require_operator),
):
    """Manually trigger an SDI Agent insights scan."""
    if endpoint_id:
        result = await db.execute(select(Endpoint).where(Endpoint.id == endpoint_id))
        endpoint = result.scalar_one_or_none()
        if not endpoint:
            raise HTTPException(status_code=404, detail="Endpoint not found")
        background_tasks.add_task(_scan_one, endpoint_id)
    else:
        background_tasks.add_task(_scan_all)
    return {"detail": "Scan triggered in background"}


async def _scan_one(endpoint_id: str):
    from app.database import async_session_factory
    from app.models.models import Endpoint
    from sqlalchemy import select
    async with async_session_factory() as db:
        result = await db.execute(select(Endpoint).where(Endpoint.id == endpoint_id))
        ep = result.scalar_one_or_none()
        if ep:
            await scan_endpoint(ep, db)


async def _scan_all():
    from app.database import async_session_factory
    async with async_session_factory() as db:
        await scan_all_endpoints(db)


# ─── Insights chat ─────────────────────────────────────────────────────────────

class InsightsChatRequest(BaseModel):
    endpoint_id: str
    message: str
    history: List[dict] = []


@router.post("/chat")
async def insights_chat(
    body: InsightsChatRequest,
    db: AsyncSession = Depends(get_db),
    _=Depends(get_current_user),
):
    """Read-only informational chat scoped to a Nutanix endpoint."""
    from app.core.config import settings
    from app.services.llm_router import LLMRouter
    import logging
    log = logging.getLogger(__name__)

    ep_result = await db.execute(select(Endpoint).where(Endpoint.id == body.endpoint_id))
    endpoint = ep_result.scalar_one_or_none()
    if not endpoint:
        raise HTTPException(status_code=404, detail="Endpoint not found")

    # VM inventory summary
    vm_result = await db.execute(
        select(VMInventory).where(VMInventory.endpoint_id == body.endpoint_id)
    )
    vms = vm_result.scalars().all()
    vm_on = sum(1 for v in vms if v.power_state == "ON")
    vm_off = len(vms) - vm_on
    total_vcpus = sum(v.num_vcpus * v.num_sockets for v in vms)
    total_mem_gb = round(sum(v.memory_mb for v in vms) / 1024, 1)
    total_disk_gb = round(
        sum(sum(d.get("disk_size_gb", 0) for d in (v.disks or [])) for v in vms), 1
    )
    clusters = sorted({v.cluster for v in vms if v.cluster})
    projects = sorted({v.project for v in vms if v.project})

    # Active insights
    ins_result = await db.execute(
        select(Insight)
        .where(Insight.endpoint_id == body.endpoint_id, Insight.dismissed == False)  # noqa: E712
        .order_by(Insight.severity.desc())
        .limit(15)
    )
    active_insights = ins_result.scalars().all()
    insights_text = "\n".join(
        f"  - [{i.severity.upper()}] {i.title}: {i.message}" for i in active_insights
    ) or "  None"

    system_prompt = f"""You are SDI Agent, a read-only infrastructure assistant for Nutanix environments.

You have visibility into the following endpoint:

Endpoint: {endpoint.name} ({endpoint.url})

VM Inventory:
  Total VMs : {len(vms)} ({vm_on} ON, {vm_off} OFF)
  vCPUs     : {total_vcpus} allocated
  RAM       : {total_mem_gb} GB allocated
  Disk      : {total_disk_gb} GB provisioned
  Clusters  : {', '.join(clusters) if clusters else 'Unknown'}
  Projects  : {', '.join(projects) if projects else 'None'}

Active Insights ({len(active_insights)}):
{insights_text}

Your role is STRICTLY informational:
- Answer questions about VMs, clusters, projects, resource usage, and insights
- Provide analysis, summaries, and recommendations
- DO NOT offer to make changes, run commands, or take any actions
- If asked to perform changes, explain this chat is read-only and direct the user to the VM management chat
Be concise, professional, and use markdown formatting."""

    messages = [
        {"role": h["role"], "content": h["content"]}
        for h in body.history[-20:]
        if h.get("role") in ("user", "assistant")
    ]
    messages.append({"role": "user", "content": body.message})

    try:
        llm = LLMRouter(
            api_key=settings.OPENROUTER_API_KEY,
            anthropic_api_key=settings.ANTHROPIC_API_KEY,
            groq_api_key=settings.GROQ_API_KEY,
        )
        response = llm.messages.create(
            model="claude-sonnet-4-6",
            max_tokens=1024,
            system=system_prompt,
            messages=messages,
        )
        return {"message": response.content[0].text}
    except Exception as e:
        log.error("insights_chat error: %s", e)
        raise HTTPException(status_code=502, detail=f"LLM error: {e}")
