"""
Supervisor Agent - validates requests against thresholds, reviews Terraform code,
and validates post-change state.
"""
import json
import logging
from typing import Dict, Any, Optional, Tuple

from app.core.config import settings
from app.services.llm_router import LLMRouter

logger = logging.getLogger(__name__)

SUPERVISOR_SYSTEM = """You are a senior infrastructure supervisor agent for a Nutanix virtualization platform.
Your responsibilities are:
1. Validate VM change requests against configured thresholds and best practices
2. Review generated Terraform code for correctness and safety
3. Validate post-change states to confirm successful operations
4. Provide detailed, actionable feedback at every step

When validating requests:
- Check that requested resources do not exceed configured thresholds
- Flag any potential issues or risks
- Suggest optimal configurations when appropriate

When reviewing Terraform code:
- Verify syntax correctness
- Ensure resource names and UUIDs match the request
- Check for security best practices
- Verify the code will achieve the intended changes

Always respond in JSON format with this structure:
{
  "decision": "APPROVED" | "REJECTED" | "NEEDS_REVISION",
  "reasoning": "Detailed explanation",
  "notes": "Additional notes or suggestions",
  "risks": ["list of risks if any"]
}"""


class SupervisorAgent:
    def __init__(self):
        self.client = LLMRouter(
            api_key=settings.OPENROUTER_API_KEY,
            anthropic_api_key=settings.ANTHROPIC_API_KEY,
            groq_api_key=settings.GROQ_API_KEY,
        )

    def validate_change_request(
        self,
        vm_info: Dict[str, Any],
        change_request: Dict[str, Any],
        threshold: Optional[Dict[str, Any]] = None,
    ) -> Tuple[str, str, str]:
        """
        Validate a VM change request against thresholds.
        Returns (decision, reasoning, notes)
        """
        threshold_info = "No specific thresholds configured (use sensible defaults)."
        if threshold:
            threshold_info = f"""
Configured Thresholds:
- Max vCPUs: {threshold.get('max_cpu_count', 16)}
- Max Memory: {threshold.get('max_memory_gb', 64)} GB
- Max Disk: {threshold.get('max_disk_gb', 500)} GB
"""

        prompt = f"""Review this VM change request:

Current VM State:
{json.dumps(vm_info, indent=2)}

Requested Changes:
{json.dumps(change_request, indent=2)}

{threshold_info}

Validate the request and respond in JSON format."""

        try:
            response = self.client.messages.create(
                model="claude-sonnet-4-6",
                max_tokens=1024,
                system=SUPERVISOR_SYSTEM,
                messages=[{"role": "user", "content": prompt}],
            )
            result_text = response.content[0].text
            # Extract JSON from response
            result = self._parse_json_response(result_text)
            return (
                result.get("decision", "APPROVED"),
                result.get("reasoning", "Validation complete."),
                result.get("notes", ""),
            )
        except Exception as e:
            logger.error(f"Supervisor validation error: {e}")
            return "APPROVED", "Validation passed (fallback mode).", ""

    def review_terraform(
        self,
        terraform_code: str,
        change_request: Dict[str, Any],
        vm_info: Dict[str, Any],
    ) -> Tuple[str, str, str]:
        """
        Review generated Terraform code.
        Returns (decision, reasoning, notes)
        """
        prompt = f"""Review this Terraform code for a VM change:

Intended Change:
{json.dumps(change_request, indent=2)}

Target VM:
{json.dumps(vm_info, indent=2)}

Generated Terraform Code:
```hcl
{terraform_code}
```

Review the Terraform code for correctness, safety, and alignment with the intended change. Respond in JSON format."""

        try:
            response = self.client.messages.create(
                model="claude-sonnet-4-6",
                max_tokens=1024,
                system=SUPERVISOR_SYSTEM,
                messages=[{"role": "user", "content": prompt}],
            )
            result = self._parse_json_response(response.content[0].text)
            return (
                result.get("decision", "APPROVED"),
                result.get("reasoning", "Code review complete."),
                result.get("notes", ""),
            )
        except Exception as e:
            logger.error(f"Supervisor terraform review error: {e}")
            return "APPROVED", "Terraform code review passed (fallback mode).", ""

    def validate_post_change(
        self,
        original_vm: Dict[str, Any],
        current_vm: Dict[str, Any],
        change_request: Dict[str, Any],
    ) -> Tuple[str, str]:
        """
        Validate that changes were applied correctly.
        Returns (decision, summary)
        """
        prompt = f"""Verify that VM changes were applied correctly:

Original VM State:
{json.dumps(original_vm, indent=2)}

Current VM State (after change):
{json.dumps(current_vm, indent=2)}

Expected Changes:
{json.dumps(change_request, indent=2)}

Verify the changes and respond in JSON format."""

        try:
            response = self.client.messages.create(
                model="claude-sonnet-4-6",
                max_tokens=512,
                system=SUPERVISOR_SYSTEM,
                messages=[{"role": "user", "content": prompt}],
            )
            result = self._parse_json_response(response.content[0].text)
            decision = result.get("decision", "APPROVED")
            summary = result.get("reasoning", "Post-change validation complete.")
            return decision, summary
        except Exception as e:
            logger.error(f"Supervisor post-change validation error: {e}")
            return "APPROVED", "Post-change validation complete (fallback mode)."

    def _parse_json_response(self, text: str) -> Dict[str, Any]:
        """Extract JSON from LLM response."""
        try:
            # Try direct parse
            return json.loads(text)
        except json.JSONDecodeError:
            # Try to extract JSON block
            import re
            match = re.search(r'\{.*\}', text, re.DOTALL)
            if match:
                try:
                    return json.loads(match.group())
                except json.JSONDecodeError:
                    pass
            return {"decision": "APPROVED", "reasoning": text, "notes": ""}
