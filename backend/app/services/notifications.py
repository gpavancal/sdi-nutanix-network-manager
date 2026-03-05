"""
Notification Service — sends Slack / Teams / generic webhook payloads
when key events occur (change approved, applied, failed, critical insight).
"""
import logging
from typing import Dict, Any, List
import httpx

logger = logging.getLogger(__name__)

EVENTS = {
    "change_approved": "Change Approved",
    "change_applied":  "Change Applied",
    "change_failed":   "Change Failed",
    "insight_critical": "Critical Insight Detected",
}


def _slack_body(event: str, payload: Dict[str, Any]) -> Dict:
    emoji = {"change_approved": "✅", "change_applied": "🚀",
             "change_failed": "❌", "insight_critical": "⚠️"}.get(event, "ℹ️")
    lines = [f"{emoji} *{EVENTS.get(event, event)}*"]
    for k, v in payload.items():
        lines.append(f"• *{k.replace('_', ' ').title()}*: {v}")
    return {"text": "\n".join(lines)}


def _teams_body(event: str, payload: Dict[str, Any]) -> Dict:
    facts = [{"name": k.replace("_", " ").title(), "value": str(v)} for k, v in payload.items()]
    return {
        "@type": "MessageCard",
        "@context": "http://schema.org/extensions",
        "themeColor": {"change_failed": "FF0000", "insight_critical": "FFA500"}.get(event, "0076D7"),
        "summary": EVENTS.get(event, event),
        "sections": [{"activityTitle": EVENTS.get(event, event), "facts": facts}],
    }


async def fire_webhooks(
    webhooks: List[Dict],
    event: str,
    payload: Dict[str, Any],
) -> None:
    """
    Fire all enabled webhooks that subscribe to `event`.
    webhooks: list of dicts with keys: url, webhook_type, events, enabled
    """
    for wh in webhooks:
        if not wh.get("enabled"):
            continue
        if event not in (wh.get("events") or []):
            continue
        wtype = wh.get("webhook_type", "generic")
        url = wh["url"]
        try:
            if wtype == "slack":
                body = _slack_body(event, payload)
            elif wtype == "teams":
                body = _teams_body(event, payload)
            else:
                body = {"event": event, **payload}

            async with httpx.AsyncClient(timeout=10) as client:
                await client.post(url, json=body)
            logger.info("Webhook fired: event=%s url=%s", event, url)
        except Exception as exc:
            logger.warning("Webhook failed: event=%s url=%s error=%s", event, url, exc)
