"""
Chatbot Agent - primary user interface for VM management.
Understands natural language, identifies change requests, and orchestrates the workflow.
"""
import json
import logging
from typing import Dict, Any, List, Optional

from app.core.config import settings
from app.services.llm_router import LLMRouter

logger = logging.getLogger(__name__)

CHATBOT_SYSTEM = """You are SDI Agent, a professional AI assistant for Nutanix VM management in an enterprise environment.

You help infrastructure teams manage virtual machines through natural language. You have access to VM inventory and can process change requests.

Your capabilities:
- Answer questions about VM configurations (CPU, RAM, disk, network, power state)
- Process requests to modify VM resources (increase/decrease CPU, RAM, disk)
- Initiate day-two operations (reboot, shutdown, power on, snapshots)
- Provide infrastructure insights and recommendations

When users request changes:
1. Confirm the specific VM and changes requested
2. Clearly state what will be changed and from what value to what value
3. Inform them the request will go through validation

When multiple VMs are selected, your operations apply to ALL of them unless the user specifies otherwise. Always confirm which VMs will be affected before executing changes.

Always be professional, precise, and concise. Format responses clearly using markdown.

When a change is requested, respond with a JSON action at the END of your message like this:
<action>
{
  "type": "change_request",
  "change_type": "resize" | "reboot" | "shutdown" | "power_on" | "snapshot",
  "changes": {
    "num_vcpus_per_socket": <vCPUs per socket — NOT total. Example: 2 sockets × 4 cores/socket = 8 total → use 4 here>,
    "num_sockets": <number of CPU sockets>,
    "memory_mb": <memory in MiB — Example: 8192 for 8 GB>,
    "snapshot_name": "<name or null>"
  }
}
</action>

IMPORTANT formatting rules:
1. ALWAYS write your conversational response text FIRST, then the <action> block at the very end.
2. NEVER start your response with <action>. There must always be text before it.
3. Only include the <action> block when a specific actionable change is being requested.
4. Do not include the <action> block for informational questions."""


class ChatbotAgent:
    def __init__(self):
        self.client = LLMRouter(
            api_key=settings.OPENROUTER_API_KEY,
            anthropic_api_key=settings.ANTHROPIC_API_KEY,
            groq_api_key=settings.GROQ_API_KEY,
        )

    def chat(
        self,
        user_message: str,
        thread_context: Dict[str, Any],
        vm_info_list: List[Dict[str, Any]],
        conversation_history: List[Dict[str, str]],
    ) -> Dict[str, Any]:
        """
        Process a user message and return a response with optional action.
        Returns dict with: message, action (optional)
        """
        # Build context message
        context_parts = []

        if vm_info_list and len(vm_info_list) == 1:
            vm_info = vm_info_list[0]
            total_disk_gb = sum(d.get("disk_size_gb", 0) for d in vm_info.get("disks", []))
            context_parts.append(f"""
**Current Thread VM Context:**
- VM Name: {vm_info.get('vm_name', 'N/A')}
- VM UUID: {vm_info.get('vm_uuid', 'N/A')}
- vCPUs: {vm_info.get('num_vcpus', 1)} per socket × {vm_info.get('num_sockets', 1)} socket(s) = {vm_info.get('num_vcpus', 1) * vm_info.get('num_sockets', 1)} total vCPUs
- Memory: {vm_info.get('memory_mb', 0)} MiB ({round(vm_info.get('memory_mb', 0)/1024, 1)} GB)
- Disks: {len(vm_info.get('disks', []))} disk(s), total {round(total_disk_gb, 1)} GB
- Power State: {vm_info.get('power_state', 'UNKNOWN')}
- Project: {vm_info.get('project', 'N/A')}
- IP Addresses: {', '.join(vm_info.get('ip_addresses', [])) or 'None'}
""")
        elif vm_info_list:
            context_parts.append(f"**{len(vm_info_list)} VMs Selected (all are in scope):**\n")
            for i, vm in enumerate(vm_info_list, 1):
                total_disk = sum(d.get("disk_size_gb", 0) for d in vm.get("disks", []))
                context_parts.append(
                    f"VM {i}: {vm['vm_name']} | "
                    f"{vm['num_vcpus'] * vm['num_sockets']}vCPU | "
                    f"{round(vm['memory_mb'] / 1024, 1)}GB RAM | "
                    f"{round(total_disk, 0)}GB Disk | "
                    f"Power: {vm['power_state']} | "
                    f"IP: {', '.join(vm['ip_addresses']) or 'N/A'}"
                )
        else:
            context_parts.append(
                "No specific VM selected for this thread. I can answer general questions or you can search and select a VM."
            )

        if thread_context.get("endpoint_name"):
            context_parts.append(f"**Endpoint:** {thread_context['endpoint_name']}")

        system_with_context = CHATBOT_SYSTEM
        if context_parts:
            system_with_context = CHATBOT_SYSTEM + "\n\n" + "\n".join(context_parts)

        # Build messages
        messages = list(conversation_history)
        messages.append({"role": "user", "content": user_message})

        try:
            import re

            response = self.client.messages.create(
                model="claude-sonnet-4-6",
                max_tokens=1024,
                system=system_with_context,
                messages=messages,
            )
            full_text = response.content[0].text

            # Parse action if present.
            # The LLM may produce any of these variants:
            #   <action>{json}</action>    — proper pair
            #   <action>{json}             — unclosed
            #   </action>{json}            — inverted (close-tag before content)
            #   /action>{json}             — model omits the '<' from </action>
            action = None
            parsed = None

            # Step 1: extract JSON — try each tag variant in order of likelihood
            ACTION_TAG = r'(?:</?action>|/action>)'
            # Variant A: proper pair
            m = re.search(r'<action>(.*?)</action>', full_text, re.DOTALL | re.IGNORECASE)
            if m:
                parsed_src = m.group(1)
            else:
                # Variant B/C/D: find the FIRST action marker; JSON follows it
                m = re.search(ACTION_TAG + r'\s*(\{.*)', full_text, re.DOTALL | re.IGNORECASE)
                if m:
                    parsed_src = m.group(1)
                    # Strip trailing close-tag if present
                    parsed_src = re.sub(r'\s*(?:</action>|/action>)\s*$', '', parsed_src, flags=re.IGNORECASE)
                else:
                    # Variant E: <action> with no closing tag at all
                    m = re.search(r'<action>(.*)', full_text, re.DOTALL | re.IGNORECASE)
                    parsed_src = m.group(1) if m else None

            if parsed_src:
                raw_json = parsed_src.strip()
                try:
                    parsed = json.loads(raw_json)
                except json.JSONDecodeError:
                    try:
                        import ast
                        parsed = ast.literal_eval(raw_json)
                    except Exception:
                        logger.warning("Chatbot: could not parse action JSON: %s", raw_json[:200])

            # Only surface change_request actions; discard info/other LLM-invented types
            if parsed and isinstance(parsed, dict) and parsed.get("type") == "change_request":
                action = parsed

            # Step 2: strip the entire action block from display text.
            # The block is always at the end — find the earliest action marker and truncate.
            marker = re.search(ACTION_TAG, full_text, re.IGNORECASE)
            if marker:
                clean_text = full_text[:marker.start()].rstrip()
            else:
                # Also handle <action> with no closing tag
                m2 = re.search(r'<action>', full_text, re.IGNORECASE)
                clean_text = full_text[:m2.start()].rstrip() if m2 else full_text.strip()

            # Guard: if the LLM returned only an action block with no preceding text,
            # provide a sensible fallback message so the chat bubble is never blank.
            if not clean_text:
                if action:
                    op = action.get("change_type", "change")
                    clean_text = f"I'll process the **{op}** request for you. Please review and approve the change below."
                else:
                    clean_text = "I'm processing your request. Please check the activity log for details."

            return {
                "message": clean_text,
                "action": action,
            }
        except Exception as e:
            logger.error(f"Chatbot error: {e}")
            err_str = str(e).lower()
            is_rate_limit = (
                "rate limit" in err_str
                or "429" in err_str
                or "quota" in err_str
                or "too many requests" in err_str
                or "models exhausted" in err_str
            )
            if is_rate_limit:
                message = (
                    "⚠️ **AI service temporarily unavailable**\n\n"
                    "The free LLM quota has been exhausted for today. "
                    "This resets automatically at midnight UTC.\n\n"
                    "**To fix this permanently**, add an Anthropic API key to your `.env` file:\n"
                    "```\nANTHROPIC_API_KEY=sk-ant-...\n```\n"
                    "Then restart the backend with `docker compose up -d --build backend`."
                )
            else:
                message = f"⚠️ **Agent error**: {e}\n\nPlease check the backend logs for details."
            return {
                "message": message,
                "action": None,
            }
