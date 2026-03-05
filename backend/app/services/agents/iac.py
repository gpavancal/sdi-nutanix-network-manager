"""
IAC Agent - generates Terraform code for VM changes and applies them via Nutanix API.
"""
import json
import logging
from typing import Dict, Any, Optional

from app.core.config import settings
from app.services.llm_router import LLMRouter

logger = logging.getLogger(__name__)

IAC_SYSTEM = """You are an Infrastructure-as-Code specialist for Nutanix virtualization.
You generate Terraform code using the Nutanix provider to make VM configuration changes.

Always generate complete, valid Terraform code using the nutanix/nutanix provider.
Include all required provider configuration blocks.

Respond ONLY with a JSON object containing:
{
  "terraform_code": "the complete HCL terraform code as a string",
  "explanation": "brief explanation of what the code does",
  "api_changes": {
    // ONLY include keys for values that are actually changing — omit unchanged fields entirely
    // Valid keys: "num_vcpus_per_socket" (int), "num_sockets" (int), "memory_size_mib" (int)
    // Example (memory-only change): {"memory_size_mib": 8192}
    // Example (CPU change): {"num_vcpus_per_socket": 2, "num_sockets": 2}
    // NEVER include null values — only include a key if it has a real integer value
  }
}

The api_changes field is applied directly to the Nutanix v3 API spec.resources — null values cause 422 errors, so only include fields that are explicitly changing."""


class IACAgent:
    def __init__(self):
        self.client = LLMRouter(
            api_key=settings.OPENROUTER_API_KEY,
            anthropic_api_key=settings.ANTHROPIC_API_KEY,
            groq_api_key=settings.GROQ_API_KEY,
        )

    def generate_terraform(
        self,
        vm_info: Dict[str, Any],
        change_request: Dict[str, Any],
        endpoint_info: Dict[str, Any],
    ) -> Dict[str, Any]:
        """
        Generate Terraform code for the requested VM changes.
        Returns dict with terraform_code, explanation, api_changes.
        """
        prompt = f"""Generate Terraform code to apply these changes to a Nutanix VM:

Current VM State:
- VM Name: {vm_info.get('vm_name')}
- VM UUID: {vm_info.get('vm_uuid')}
- Current vCPUs: {vm_info.get('num_vcpus', 1)} per socket, {vm_info.get('num_sockets', 1)} socket(s)
- Current Memory: {vm_info.get('memory_mb', 1024)} MiB ({round(vm_info.get('memory_mb', 1024)/1024, 1)} GB)
- Current Disks: {json.dumps(vm_info.get('disks', []))}
- Project: {vm_info.get('project', 'N/A')}

Requested Changes:
{json.dumps(change_request, indent=2)}

Nutanix Endpoint:
- URL: {endpoint_info.get('url')}
- Username: {endpoint_info.get('username')}
- Project: {endpoint_info.get('project', 'N/A')}

Generate the Terraform code and respond in JSON format."""

        try:
            response = self.client.messages.create(
                model="claude-sonnet-4-6",
                max_tokens=2048,
                system=IAC_SYSTEM,
                messages=[{"role": "user", "content": prompt}],
            )
            result = self._parse_json_response(response.content[0].text)
            return result
        except Exception as e:
            logger.error(f"IAC terraform generation error: {e}")
            return self._fallback_terraform(vm_info, change_request, endpoint_info)

    def _fallback_terraform(
        self,
        vm_info: Dict[str, Any],
        change_request: Dict[str, Any],
        endpoint_info: Dict[str, Any],
    ) -> Dict[str, Any]:
        """Generate basic Terraform as fallback."""
        vm_uuid = vm_info.get("vm_uuid", "")
        vm_name = vm_info.get("vm_name", "vm")
        # Support both new key (num_vcpus_per_socket) and old key (num_vcpus)
        num_vcpus = change_request.get("num_vcpus_per_socket",
                        change_request.get("num_vcpus", vm_info.get("num_vcpus", 1)))
        num_sockets = change_request.get("num_sockets", vm_info.get("num_sockets", 1))
        memory_mb = change_request.get("memory_mb", vm_info.get("memory_mb", 1024))

        terraform_code = f'''terraform {{
  required_providers {{
    nutanix = {{
      source  = "nutanix/nutanix"
      version = "~> 1.7"
    }}
  }}
}}

provider "nutanix" {{
  username = "{endpoint_info.get('username', 'admin')}"
  password = var.nutanix_password
  endpoint = "{endpoint_info.get('url', '').replace('https://', '').replace(':9440', '')}"
  insecure = true
  port     = 9440
}}

variable "nutanix_password" {{
  description = "Nutanix Prism Central password"
  type        = string
  sensitive   = true
}}

# Import existing VM: terraform import nutanix_virtual_machine.target {vm_uuid}
resource "nutanix_virtual_machine" "target" {{
  name                 = "{vm_name}"
  num_vcpus_per_socket = {num_vcpus}
  num_sockets          = {num_sockets}
  memory_size_mib      = {memory_mb}
}}
'''
        api_changes = {}
        # Support both new key (num_vcpus_per_socket) and old key (num_vcpus)
        if "num_vcpus_per_socket" in change_request:
            api_changes["num_vcpus_per_socket"] = change_request["num_vcpus_per_socket"]
        elif "num_vcpus" in change_request:
            api_changes["num_vcpus_per_socket"] = change_request["num_vcpus"]
        if "num_sockets" in change_request:
            api_changes["num_sockets"] = change_request["num_sockets"]
        if "memory_mb" in change_request:
            api_changes["memory_size_mib"] = change_request["memory_mb"]

        return {
            "terraform_code": terraform_code,
            "explanation": f"Update {vm_name} configuration as requested.",
            "api_changes": api_changes,
        }

    def _parse_json_response(self, text: str) -> Dict[str, Any]:
        """Extract JSON from LLM response."""
        try:
            return json.loads(text)
        except json.JSONDecodeError:
            import re
            match = re.search(r'\{.*\}', text, re.DOTALL)
            if match:
                try:
                    return json.loads(match.group())
                except json.JSONDecodeError:
                    pass
            return {"terraform_code": text, "explanation": "Generated code", "api_changes": {}}
