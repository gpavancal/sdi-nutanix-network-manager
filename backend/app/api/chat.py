"""
Chat API - handles user messages, orchestrates agent workflow, and manages change requests.
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from datetime import datetime, timezone
from typing import Optional
import logging

from app.database import get_db
from app.models.models import (
    Thread, Message, Endpoint, VMInventory, Threshold,
    ChangeRequest, LogEntry, WebhookConfig,
)
from app.schemas.schemas import ChatRequest, ChangeRequestResponse, DayTwoOpRequest, RollbackRequest
from app.services.notifications import fire_webhooks
from app.services.agents.chatbot import ChatbotAgent
from app.services.agents.supervisor import SupervisorAgent
from app.services.agents.iac import IACAgent
from app.services.nutanix import make_nutanix_client
from app.api.deps import get_current_user, require_operator

router = APIRouter(prefix="/chat", tags=["chat"])
logger = logging.getLogger(__name__)


async def add_log(
    db: AsyncSession,
    thread_id: str,
    agent: str,
    step: str,
    content: str,
    status: str = "info",
    change_request_id: Optional[str] = None,
):
    """Helper to add a log entry."""
    log = LogEntry(
        thread_id=thread_id,
        agent=agent,
        step=step,
        content=content,
        status=status,
        change_request_id=change_request_id,
    )
    db.add(log)
    await db.flush()


async def add_message(db: AsyncSession, thread_id: str, role: str, content: str, message_type: str = "chat"):
    msg = Message(thread_id=thread_id, role=role, content=content, message_type=message_type)
    db.add(msg)
    await db.flush()


async def _fetch_and_update_vm_state(
    db: AsyncSession,
    client,
    vm_uuid: str,
    change_type: str,
    endpoint_id: str,
    change_data: dict | None = None,
) -> str:
    """
    Update the local VMInventory row immediately and return a markdown config
    section for the chat message.

    Power ops (power_on / shutdown / reboot): inventory is updated instantly
    using the known expected state — no Nutanix API call needed.

    Resize: uses the approved change_data values directly (Nutanix applies changes
    asynchronously, so get_vm() immediately after update_vm() returns stale values).
    """
    EXPECTED_POWER = {
        "power_on": "ON",
        "shutdown": "OFF",
        "reboot":   "ON",
    }

    # ── Fetch the inventory row (needed for both paths) ──────────────────────
    inv_result = await db.execute(
        select(VMInventory).where(
            VMInventory.vm_uuid == vm_uuid,
            VMInventory.endpoint_id == endpoint_id,
        )
    )
    inv = inv_result.scalar_one_or_none()

    # ── Power ops: update immediately without a Nutanix round-trip ───────────
    if change_type in EXPECTED_POWER:
        power_state = EXPECTED_POWER[change_type]

        if inv:
            inv.power_state = power_state
            await db.flush()

        # Build config summary from existing DB row (already accurate)
        vcpus_per_socket = inv.num_vcpus  if inv else 1
        sockets          = inv.num_sockets if inv else 1
        total_vcpus      = vcpus_per_socket * sockets
        memory_gb        = round((inv.memory_mb if inv else 0) / 1024, 1)
        total_disk_gb    = round(sum(d.get("disk_size_gb", 0) for d in (inv.disks or [])), 1)
        ips              = inv.ip_addresses or [] if inv else []

        power_icon = "🟢" if power_state == "ON" else "🔴"
        lines = [
            "\n\n**Updated VM Configuration:**",
            "| Resource | Value |",
            "|---|---|",
            f"| Power State | {power_icon} {power_state} |",
            f"| vCPUs | {total_vcpus} ({sockets} socket × {vcpus_per_socket}) |",
            f"| Memory | {memory_gb} GB |",
            f"| Total Disk | {total_disk_gb} GB |",
        ]
        if ips:
            lines.append(f"| IP Address | {', '.join(ips)} |")
        return "\n".join(lines)

    # ── Resize: derive new values from the approved change request ───────────
    # Nutanix applies changes asynchronously — calling get_vm() immediately
    # after update_vm() returns the pre-change (stale) values.  We know exactly
    # what was requested, so use those values to update inventory and the message.
    api_chg = (change_data or {}).get("api_changes", {})
    cd      = change_data or {}

    def _pick(api_key, cd_key, fallback):
        """Return the first non-None value from api_changes, change_data, fallback."""
        v = api_chg.get(api_key)
        if v is not None:
            return v
        v = cd.get(cd_key)
        if v is not None:
            return v
        return fallback

    # num_vcpus_per_socket is the new key; num_vcpus is the old key (backward compat)
    _cd_vcpus = cd.get("num_vcpus_per_socket") if cd.get("num_vcpus_per_socket") is not None \
        else cd.get("num_vcpus")
    vcpus_per_socket = api_chg.get("num_vcpus_per_socket") if api_chg.get("num_vcpus_per_socket") is not None \
        else (_cd_vcpus if _cd_vcpus is not None else (inv.num_vcpus if inv else 1))
    sockets          = _pick("num_sockets",          "num_sockets", inv.num_sockets if inv else 1)
    memory_mib       = _pick("memory_size_mib",      "memory_mb",   inv.memory_mb   if inv else 0)

    total_vcpus   = vcpus_per_socket * sockets
    memory_gb     = round(memory_mib / 1024, 1)
    power_state   = inv.power_state if inv else "ON"
    ips           = inv.ip_addresses or [] if inv else []
    total_disk_gb = round(sum(d.get("disk_size_gb", 0) for d in (inv.disks or [])), 1)

    if inv:
        inv.num_vcpus   = vcpus_per_socket
        inv.num_sockets = sockets
        inv.memory_mb   = memory_mib
        await db.flush()

    power_icon = "🟢" if power_state == "ON" else ("🔴" if power_state == "OFF" else "🟡")
    lines = [
        "\n\n**Updated VM Configuration:**",
        "| Resource | Value |",
        "|---|---|",
        f"| Power State | {power_icon} {power_state} |",
        f"| vCPUs | {total_vcpus} ({sockets} socket × {vcpus_per_socket}) |",
        f"| Memory | {memory_gb} GB |",
        f"| Total Disk | {total_disk_gb} GB |",
    ]
    if ips:
        lines.append(f"| IP Address | {', '.join(ips)} |")
    return "\n".join(lines)


@router.post("/{thread_id}")
async def process_chat(
    thread_id: str,
    request: ChatRequest,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_operator),
):
    # Load thread
    result = await db.execute(select(Thread).where(Thread.id == thread_id))
    thread = result.scalar_one_or_none()
    if not thread:
        raise HTTPException(status_code=404, detail="Thread not found")

    # Save user message
    await add_message(db, thread_id, "user", request.message)
    await add_log(db, thread_id, "chatbot", "User Message", request.message, "info")

    # Auto-name the thread from the first user message if still at default title
    if thread.title in ("New Thread", "", None):
        auto_title = request.message.strip()[:50]
        if len(request.message.strip()) > 50:
            auto_title += "…"
        thread.title = auto_title
        await db.flush()

    # Load VM info — supports both multi-VM (vm_uuids) and legacy single-VM (vm_uuid)
    vm_info_list = []
    if thread.vm_uuids and thread.endpoint_id:
        for entry in thread.vm_uuids:
            vm_result = await db.execute(
                select(VMInventory).where(
                    VMInventory.vm_uuid == entry["vm_uuid"],
                    VMInventory.endpoint_id == thread.endpoint_id,
                )
            )
            vm_obj = vm_result.scalar_one_or_none()
            if vm_obj:
                vm_info_list.append({
                    "vm_uuid": vm_obj.vm_uuid,
                    "vm_name": vm_obj.vm_name,
                    "num_vcpus": vm_obj.num_vcpus,
                    "num_sockets": vm_obj.num_sockets,
                    "memory_mb": vm_obj.memory_mb,
                    "disks": vm_obj.disks or [],
                    "power_state": vm_obj.power_state,
                    "ip_addresses": vm_obj.ip_addresses or [],
                    "project": vm_obj.project,
                })
    elif thread.vm_uuid and thread.endpoint_id:
        # Backward compat: single-VM threads
        vm_result = await db.execute(
            select(VMInventory).where(
                VMInventory.vm_uuid == thread.vm_uuid,
                VMInventory.endpoint_id == thread.endpoint_id,
            )
        )
        vm_obj = vm_result.scalar_one_or_none()
        if vm_obj:
            vm_info_list.append({
                "vm_uuid": vm_obj.vm_uuid,
                "vm_name": vm_obj.vm_name,
                "num_vcpus": vm_obj.num_vcpus,
                "num_sockets": vm_obj.num_sockets,
                "memory_mb": vm_obj.memory_mb,
                "disks": vm_obj.disks or [],
                "power_state": vm_obj.power_state,
                "ip_addresses": vm_obj.ip_addresses or [],
                "project": vm_obj.project,
            })

    vm_info = vm_info_list[0] if vm_info_list else None  # primary VM for backward compat

    # Load endpoint info
    endpoint_info = {}
    if thread.endpoint_id:
        ep_result = await db.execute(select(Endpoint).where(Endpoint.id == thread.endpoint_id))
        ep = ep_result.scalar_one_or_none()
        if ep:
            endpoint_info = {
                "name": ep.name,
                "url": ep.url,
                "username": ep.username,
                "password": ep.password,
                "project": ep.project,
            }

    # Load recent conversation history
    msg_result = await db.execute(
        select(Message)
        .where(Message.thread_id == thread_id, Message.role.in_(["user", "assistant"]))
        .order_by(Message.created_at.desc())
        .limit(20)
    )
    recent_msgs = msg_result.scalars().all()
    history = [
        {"role": m.role, "content": m.content}
        for m in reversed(list(recent_msgs)[1:])  # exclude just-added user msg
    ]

    thread_context = {
        "endpoint_name": endpoint_info.get("name", ""),
        "vm_name": thread.vm_name or "",
    }

    # Call chatbot agent
    chatbot = ChatbotAgent()
    response = chatbot.chat(request.message, thread_context, vm_info_list, history)

    assistant_message = response["message"]
    action = response.get("action")
    if action and "changes" in action:
        # Strip null values — only send what the user actually requested
        action["changes"] = {k: v for k, v in action["changes"].items() if v is not None}

    vm_scope = ", ".join(v["vm_name"] for v in vm_info_list) if vm_info_list else "no VM"
    await add_log(db, thread_id, "chatbot", "Response Generated",
                  f"SDI Agent responded. VM scope: {vm_scope}. Action detected: {action.get('change_type') if action else 'none'}.",
                  "success")

    # Handle action if present
    change_request_id = None
    if action and vm_info_list:
        changes = action.get("changes", {})
        op_type = action.get("change_type", "resize")

        if op_type in ("reboot", "shutdown", "power_on", "snapshot"):
            # Day-2 operation — create one ChangeRequest per VM
            created_ids = []
            for vi in vm_info_list:
                change_req = ChangeRequest(
                    thread_id=thread_id,
                    vm_uuid=vi["vm_uuid"],
                    vm_name=vi["vm_name"],
                    change_type=op_type,
                    change_data=changes,
                    status="validated",
                )
                db.add(change_req)
                await db.flush()
                created_ids.append(change_req.id)
                await add_log(
                    db, thread_id, "chatbot", "Day-2 Operation",
                    f"Requested operation: {op_type} for {vi['vm_name']}",
                    "info", change_req.id,
                )

            change_request_id = created_ids[0] if created_ids else None
            vm_names = ", ".join(f"`{vi['vm_name']}`" for vi in vm_info_list)
            assistant_message += f"\n\n> **Pending Approval:** {op_type.upper()} operation for {vm_names}. Please review and approve below."

        else:
            # Resource change — run full workflow against the primary (first) VM,
            # then create one ChangeRequest per VM with the same changes/Terraform.
            await add_log(db, thread_id, "chatbot", "Change Request Initiated",
                          f"Processing change request for {len(vm_info_list)} VM(s)", "info")

            # Load threshold using primary VM's project
            threshold = None
            if thread.endpoint_id:
                project_filter = vm_info.get("project") or "__global__"
                th_result = await db.execute(
                    select(Threshold).where(
                        Threshold.endpoint_id == thread.endpoint_id,
                        Threshold.project.in_([project_filter, "__global__"]),
                    )
                )
                thresholds = th_result.scalars().all()
                if thresholds:
                    # Prefer project-specific
                    project_specific = [t for t in thresholds if t.project == project_filter]
                    selected = project_specific[0] if project_specific else thresholds[0]
                    threshold = {
                        "max_cpu_count": selected.max_cpu_count,
                        "max_memory_gb": selected.max_memory_gb,
                        "max_disk_gb": selected.max_disk_gb,
                    }

            # Step 1: Supervisor validates request (against primary VM)
            threshold_detail = (
                f"Limits — CPU: {threshold['max_cpu_count']} vCPUs, "
                f"RAM: {threshold['max_memory_gb']} GB, Disk: {threshold['max_disk_gb']} GB"
                if threshold else "No threshold configured (defaults apply)"
            )
            changes_detail = ", ".join(
                f"{k}: {v}" for k, v in changes.items() if v is not None
            ) or "no changes specified"
            await add_log(db, thread_id, "supervisor", "Validation Started",
                          f"Validating change request against policies.\n"
                          f"Requested changes: {changes_detail}\n"
                          f"{threshold_detail}", "pending")
            supervisor = SupervisorAgent()
            decision, reasoning, notes = supervisor.validate_change_request(vm_info, changes, threshold)

            if decision == "REJECTED":
                await add_log(db, thread_id, "supervisor", "Validation Failed",
                              f"Request REJECTED.\n\nReasoning: {reasoning}\n\nNotes: {notes}", "error")
                await add_message(
                    db, thread_id, "assistant",
                    f"⛔ **Request Rejected by Supervisor**\n\n{reasoning}\n\n{notes}",
                    "status",
                )
                await db.commit()
                return {"message": f"⛔ **Request Rejected**\n\n{reasoning}", "change_request_id": None}

            await add_log(db, thread_id, "supervisor", "Validation Passed",
                          f"Request APPROVED.\n\nReasoning: {reasoning}", "success")

            # Step 2: IAC generates Terraform (using primary VM as template)
            await add_log(db, thread_id, "iac", "Code Generation Started",
                          f"Generating Terraform for changes: {changes_detail}", "pending")
            iac = IACAgent()
            iac_result = iac.generate_terraform(vm_info, changes, endpoint_info)
            terraform_code = iac_result.get("terraform_code", "")
            explanation = iac_result.get("explanation", "")

            await add_log(db, thread_id, "iac", "Terraform Generated",
                          f"{explanation}\n\n```hcl\n{terraform_code}\n```" if terraform_code else explanation,
                          "success")

            # Step 3: Supervisor reviews Terraform
            await add_log(db, thread_id, "supervisor", "Code Review Started",
                          "Reviewing generated Terraform code for correctness and safety.", "pending")
            tf_decision, tf_reasoning, tf_notes = supervisor.review_terraform(
                terraform_code, changes, vm_info
            )
            if tf_decision == "REJECTED":
                await add_log(db, thread_id, "supervisor", "Code Review Failed",
                              f"Terraform REJECTED.\n\nReasoning: {tf_reasoning}", "error")
                await add_message(
                    db, thread_id, "assistant",
                    f"⛔ **Terraform Review Failed**\n\n{tf_reasoning}",
                    "status",
                )
                await db.commit()
                return {"message": f"⛔ **Code Review Failed**\n\n{tf_reasoning}", "change_request_id": None}

            await add_log(db, thread_id, "supervisor", "Code Review Passed",
                          f"Terraform APPROVED.\n\nReasoning: {tf_reasoning}", "success")

            # Create one ChangeRequest per VM
            created_ids = []
            for vi in vm_info_list:
                change_req = ChangeRequest(
                    thread_id=thread_id,
                    vm_uuid=vi["vm_uuid"],
                    vm_name=vi["vm_name"],
                    change_type="resize",
                    change_data={**changes, "api_changes": iac_result.get("api_changes", {})},
                    terraform_code=terraform_code,
                    validation_notes=f"Supervisor: {reasoning}\n\nTerraform Review: {tf_reasoning}",
                    status="validated",
                )
                db.add(change_req)
                await db.flush()
                created_ids.append(change_req.id)

            change_request_id = created_ids[0] if created_ids else None

            await add_log(
                db, thread_id, "system", "Awaiting Approval",
                f"{len(created_ids)} change request(s) validated and ready for approval.",
                "warning", change_request_id,
            )
            assistant_message += "\n\n> ✅ **Validated & Ready for Approval** — The change has been reviewed by the Supervisor and IAC agent. Please review the Terraform code in the Activity Log and **Approve** or **Reject** below."

    # Save assistant message
    await add_message(db, thread_id, "assistant", assistant_message)
    await db.commit()

    return {
        "message": assistant_message,
        "change_request_id": change_request_id,
    }


@router.post("/{thread_id}/changes/{change_id}/approve")
async def approve_change(
    thread_id: str,
    change_id: str,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_operator),
):
    result = await db.execute(
        select(ChangeRequest).where(ChangeRequest.id == change_id, ChangeRequest.thread_id == thread_id)
    )
    change = result.scalar_one_or_none()
    if not change:
        raise HTTPException(status_code=404, detail="Change request not found")
    if change.status not in ("validated", "pending"):
        raise HTTPException(status_code=400, detail=f"Cannot approve change in status: {change.status}")

    change.status = "approved"
    change.approved_at = datetime.now(timezone.utc)

    # Load thread and VM
    thread_result = await db.execute(select(Thread).where(Thread.id == thread_id))
    thread = thread_result.scalar_one_or_none()

    _change_desc = change.change_type.replace("_", " ").title()
    await add_log(db, thread_id, "system", "Change Approved",
                  f"{_change_desc} approved for VM {change.vm_name}. Initiating application...",
                  "success", change_id)

    # Load endpoint
    ep_result = await db.execute(select(Endpoint).where(Endpoint.id == thread.endpoint_id))
    endpoint = ep_result.scalar_one_or_none()

    # Load webhooks for notifications
    wh_result = await db.execute(select(WebhookConfig).where(WebhookConfig.enabled == True))  # noqa: E712
    webhooks = [{"url": w.url, "webhook_type": w.webhook_type, "events": w.events, "enabled": w.enabled}
                for w in wh_result.scalars().all()]
    await fire_webhooks(webhooks, "change_approved", {
        "vm_name": change.vm_name, "change_type": change.change_type,
    })

    change.status = "applying"
    await db.flush()

    try:
        client = make_nutanix_client(endpoint.url, endpoint.username, endpoint.password, endpoint.project)

        # Capture pre-change VM state for rollback (resize operations only)
        if change.change_type == "resize":
            try:
                pre_vm = client.get_vm(change.vm_uuid)
                resources = pre_vm.get("status", {}).get("resources", {})
                change.pre_change_state = {
                    "num_vcpus_per_socket": resources.get("num_vcpus_per_socket"),
                    "num_sockets": resources.get("num_sockets"),
                    "memory_size_mib": resources.get("memory_size_mib"),
                }
            except Exception:
                pass  # non-fatal — rollback simply won't be available

        if change.change_type == "reboot":
            await add_log(db, thread_id, "iac", "Executing Reboot",
                          f"Sending reboot command to VM {change.vm_name}", "pending", change_id)
            client.reboot_vm(change.vm_uuid)
            result_msg = f"VM {change.vm_name} reboot initiated successfully."

        elif change.change_type == "shutdown":
            await add_log(db, thread_id, "iac", "Executing Shutdown",
                          f"Sending shutdown command to VM {change.vm_name}", "pending", change_id)
            client.shutdown_vm(change.vm_uuid)
            result_msg = f"VM {change.vm_name} shutdown initiated successfully."

        elif change.change_type == "power_on":
            await add_log(db, thread_id, "iac", "Powering On",
                          f"Sending power-on command to VM {change.vm_name}", "pending", change_id)
            client.power_on_vm(change.vm_uuid)
            result_msg = f"VM {change.vm_name} power-on initiated successfully."

        elif change.change_type == "snapshot":
            snapshot_name = change.change_data.get("snapshot_name", f"snap-{change.vm_name}-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}")
            await add_log(db, thread_id, "iac", "Creating Snapshot",
                          f"Creating snapshot '{snapshot_name}' for VM {change.vm_name}", "pending", change_id)
            client.create_snapshot(change.vm_uuid, snapshot_name)
            result_msg = f"Snapshot '{snapshot_name}' created for VM {change.vm_name}."

        else:  # resize
            api_changes = change.change_data.get("api_changes", {})
            if not api_changes:
                # Build from change_data directly — skip null values
                # Support both new key (num_vcpus_per_socket) and old key (num_vcpus)
                api_changes = {}
                vcpus_val = change.change_data.get("num_vcpus_per_socket") \
                    if change.change_data.get("num_vcpus_per_socket") is not None \
                    else change.change_data.get("num_vcpus")
                if vcpus_val is not None:
                    api_changes["num_vcpus_per_socket"] = vcpus_val
                if change.change_data.get("num_sockets") is not None:
                    api_changes["num_sockets"] = change.change_data["num_sockets"]
                if change.change_data.get("memory_mb") is not None:
                    api_changes["memory_size_mib"] = change.change_data["memory_mb"]

            # Build human-readable before → after summary for the log
            pre = change.pre_change_state or {}
            _change_parts = []
            if "num_vcpus_per_socket" in api_changes or "num_sockets" in api_changes:
                old_vcpus = (pre.get("num_vcpus_per_socket", 1) * pre.get("num_sockets", 1))
                new_vcpus = (
                    api_changes.get("num_vcpus_per_socket", pre.get("num_vcpus_per_socket", 1)) *
                    api_changes.get("num_sockets", pre.get("num_sockets", 1))
                )
                _change_parts.append(f"vCPUs: {old_vcpus} → {new_vcpus}")
            if "memory_size_mib" in api_changes:
                old_mem = round(pre.get("memory_size_mib", 0) / 1024, 1)
                new_mem = round(api_changes["memory_size_mib"] / 1024, 1)
                _change_parts.append(f"Memory: {old_mem} GB → {new_mem} GB")
            _change_summary = ", ".join(_change_parts) if _change_parts else "resource configuration"

            await add_log(db, thread_id, "iac", "Applying Configuration",
                          f"VM {change.vm_name}: {_change_summary}\nSubmitting update to Nutanix API...",
                          "pending", change_id)
            client.update_vm(change.vm_uuid, api_changes)
            result_msg = f"VM {change.vm_name} configuration updated successfully."

        change.status = "applied"
        change.applied_at = datetime.now(timezone.utc)
        change.applied_result = result_msg

        _applied_detail = result_msg
        if change.change_type == "resize" and _change_parts:
            _applied_detail = f"{result_msg}\nChanged: {_change_summary}"
        await add_log(db, thread_id, "system", "Change Applied",
                      _applied_detail, "success", change_id)
        await fire_webhooks(webhooks, "change_applied", {
            "vm_name": change.vm_name, "change_type": change.change_type, "result": result_msg,
        })

        # Update inventory and build config section for the completion message
        config_section = await _fetch_and_update_vm_state(
            db, client, change.vm_uuid, change.change_type, thread.endpoint_id,
            change_data=change.change_data,
        )

        await add_message(
            db, thread_id, "assistant",
            f"✅ **Operation Complete**\n\n{result_msg}{config_section}",
            "status",
        )

        # Trigger background full-sync so rest of inventory is also fresh
        import asyncio
        from app.services.scheduler import _sync_endpoint_inventory
        asyncio.create_task(_sync_endpoint_inventory(thread.endpoint_id))

    except Exception as e:
        change.status = "failed"
        error_msg = str(e)
        change.applied_result = f"Failed: {error_msg}"
        await add_log(db, thread_id, "iac", "Application Failed",
                      f"Error applying change: {error_msg}", "error", change_id)
        await fire_webhooks(webhooks, "change_failed", {
            "vm_name": change.vm_name, "change_type": change.change_type, "error": error_msg,
        })
        await add_message(
            db, thread_id, "assistant",
            f"❌ **Operation Failed**\n\n{error_msg}\n\nPlease check connectivity to the Nutanix endpoint and retry.",
            "status",
        )

    await db.commit()
    return {"status": change.status, "result": change.applied_result}


@router.post("/{thread_id}/changes/{change_id}/reject")
async def reject_change(
    thread_id: str,
    change_id: str,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_operator),
):
    result = await db.execute(
        select(ChangeRequest).where(ChangeRequest.id == change_id, ChangeRequest.thread_id == thread_id)
    )
    change = result.scalar_one_or_none()
    if not change:
        raise HTTPException(status_code=404, detail="Change request not found")
    change.status = "rejected"
    await add_log(db, thread_id, "system", "Change Rejected",
                  "User rejected the change request. No changes were applied.", "warning", change_id)
    await add_message(
        db, thread_id, "assistant",
        "🚫 **Change Request Rejected**\n\nNo changes were applied to the VM. You can submit a new request if needed.",
        "status",
    )
    await db.commit()
    return {"status": "rejected"}


@router.post("/{thread_id}/day2")
async def day_two_operation(
    thread_id: str,
    request: DayTwoOpRequest,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_operator),
):
    """Initiate a day-2 operation directly from the thread."""
    thread_result = await db.execute(select(Thread).where(Thread.id == thread_id))
    thread = thread_result.scalar_one_or_none()
    if not thread:
        raise HTTPException(status_code=404, detail="Thread not found")
    if not thread.vm_uuid:
        raise HTTPException(status_code=400, detail="No VM associated with this thread")

    vm_result = await db.execute(
        select(VMInventory).where(
            VMInventory.vm_uuid == thread.vm_uuid,
            VMInventory.endpoint_id == thread.endpoint_id,
        )
    )
    vm = vm_result.scalar_one_or_none()

    change_data = {"operation": request.operation}
    if request.snapshot_name:
        change_data["snapshot_name"] = request.snapshot_name

    change_req = ChangeRequest(
        thread_id=thread_id,
        vm_uuid=thread.vm_uuid,
        vm_name=thread.vm_name or (vm.vm_name if vm else "Unknown"),
        change_type=request.operation,
        change_data=change_data,
        status="validated",
    )
    db.add(change_req)
    await add_log(
        db, thread_id, "system", "Day-2 Operation Queued",
        f"Operation '{request.operation}' queued for VM {change_req.vm_name}. Awaiting approval.",
        "info",
    )
    await add_message(
        db, thread_id, "assistant",
        f"🔧 **Day-2 Operation: {request.operation.upper()}**\n\nOperation queued for `{change_req.vm_name}`. Please review and approve in the Activity Log.",
        "status",
    )
    await db.commit()
    return {"change_request_id": change_req.id}


@router.post("/{thread_id}/changes/{change_id}/rollback")
async def rollback_change(
    thread_id: str,
    change_id: str,
    body: RollbackRequest,
    db: AsyncSession = Depends(get_db),
    _=Depends(require_operator),
):
    """
    Restore a VM to its state before a resize was applied.
    Requires pre_change_state to have been captured at apply time.
    Optionally requires a PIN if configured.
    """
    result = await db.execute(
        select(ChangeRequest).where(ChangeRequest.id == change_id, ChangeRequest.thread_id == thread_id)
    )
    change = result.scalar_one_or_none()
    if not change:
        raise HTTPException(status_code=404, detail="Change request not found")
    if change.status != "applied":
        raise HTTPException(status_code=400, detail="Only applied changes can be rolled back")
    if not change.pre_change_state:
        raise HTTPException(status_code=400, detail="No pre-change state captured — rollback not available")

    # Verify PIN if required
    from app.models.models import AppSettings
    settings_result = await db.execute(select(AppSettings).where(AppSettings.id == "global"))
    app_settings = settings_result.scalar_one_or_none()
    if app_settings and app_settings.require_pin_for_apply and app_settings.approval_pin_hash:
        if not body.pin:
            raise HTTPException(status_code=403, detail="PIN required for rollback")
        from passlib.hash import bcrypt
        if not bcrypt.verify(body.pin, app_settings.approval_pin_hash):
            raise HTTPException(status_code=403, detail="Invalid PIN")

    thread_result = await db.execute(select(Thread).where(Thread.id == thread_id))
    thread = thread_result.scalar_one_or_none()
    ep_result = await db.execute(select(Endpoint).where(Endpoint.id == thread.endpoint_id))
    endpoint = ep_result.scalar_one_or_none()

    try:
        client = make_nutanix_client(endpoint.url, endpoint.username, endpoint.password, endpoint.project)
        client.update_vm(change.vm_uuid, change.pre_change_state)

        change.status = "rolled_back"
        await add_log(db, thread_id, "system", "Change Rolled Back",
                      f"VM {change.vm_name} restored to pre-change state.", "success", change_id)
        await add_message(
            db, thread_id, "assistant",
            f"↩️ **Rollback Complete**\n\nVM `{change.vm_name}` has been restored to its previous configuration.",
            "status",
        )
    except Exception as e:
        await add_log(db, thread_id, "system", "Rollback Failed",
                      f"Rollback error: {e}", "error", change_id)
        raise HTTPException(status_code=500, detail=f"Rollback failed: {e}") from e

    await db.commit()
    return {"status": "rolled_back", "pre_change_state": change.pre_change_state}
