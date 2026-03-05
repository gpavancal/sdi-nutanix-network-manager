"""
Nutanix Prism Central REST API v3 client.
Handles VM inventory collection and VM operations.
"""
import httpx
import logging
from typing import List, Dict, Any, Optional

logger = logging.getLogger(__name__)


class NutanixClient:
    def __init__(
        self,
        url: str,
        username: str,
        password: str,
        project: Optional[str] = None,
        ssl_verify: bool = True,
    ):
        self.base_url = url.rstrip("/")
        if not self.base_url.startswith("https://"):
            self.base_url = f"https://{self.base_url}"
        if ":9440" not in self.base_url and "/api" not in self.base_url:
            self.base_url = f"{self.base_url}:9440"
        self.auth = (username, password)
        self.project = project
        self._ssl_verify = ssl_verify

    def _client(self) -> httpx.Client:
        return httpx.Client(
            auth=self.auth,
            verify=self._ssl_verify,
            timeout=120.0,
            headers={"Content-Type": "application/json"},
        )

    def list_vms(self, page_size: int = 5000) -> List[Dict[str, Any]]:
        """Fetch all VMs from Prism Central using pagination."""
        all_entities: List[Dict[str, Any]] = []
        offset = 0
        base_payload: Dict[str, Any] = {"kind": "vm", "length": page_size}
        if self.project:
            base_payload["filter"] = f"project_name=={self.project}"

        with self._client() as client:
            while True:
                payload = {**base_payload, "offset": offset}
                response = client.post(
                    f"{self.base_url}/api/nutanix/v3/vms/list",
                    json=payload,
                )
                response.raise_for_status()
                data = response.json()
                entities = data.get("entities", [])
                all_entities.extend(entities)
                total = data.get("metadata", {}).get("total_matches", len(all_entities))
                logger.info("list_vms: fetched %d/%d (offset=%d)", len(all_entities), total, offset)
                if len(all_entities) >= total or not entities:
                    break
                offset += len(entities)

        return all_entities

    def get_vm(self, vm_uuid: str) -> Dict[str, Any]:
        """Fetch a single VM by UUID."""
        with self._client() as client:
            response = client.get(f"{self.base_url}/api/nutanix/v3/vms/{vm_uuid}")
            response.raise_for_status()
            return response.json()

    def update_vm(self, vm_uuid: str, spec_update: Dict[str, Any]) -> Dict[str, Any]:
        """
        Update VM configuration via Nutanix v3 PUT.

        The v3 API requires:
        1. The full current spec (GET → modify → PUT)
        2. No null values for required resource fields
        3. status block removed from the payload
        """
        current = self.get_vm(vm_uuid)

        # Strip None values — Nutanix rejects null for required resource fields (→ 422)
        clean_update = {k: v for k, v in spec_update.items() if v is not None}

        # Merge only the non-null changes into the current resources
        current_spec = current.get("spec", {})
        resources = current_spec.get("resources", {})
        resources.update(clean_update)
        current_spec["resources"] = resources
        current["spec"] = current_spec

        # Remove status — not accepted in PUT body
        current.pop("status", None)

        logger.debug("update_vm %s payload keys: %s | changes: %s",
                     vm_uuid, list(current.keys()), clean_update)

        with self._client() as client:
            response = client.put(
                f"{self.base_url}/api/nutanix/v3/vms/{vm_uuid}",
                json=current,
            )
            try:
                response.raise_for_status()
            except Exception:
                logger.error("update_vm %s → %s %s", vm_uuid, response.status_code, response.text[:500])
                raise
            return response.json()

    def reboot_vm(self, vm_uuid: str) -> Dict[str, Any]:
        """Send ACPI reboot to a VM."""
        with self._client() as client:
            response = client.post(
                f"{self.base_url}/api/nutanix/v3/vms/{vm_uuid}/acpi_reboot",
                json={},
            )
            response.raise_for_status()
            return response.json()

    def power_on_vm(self, vm_uuid: str) -> Dict[str, Any]:
        """Power on a VM by setting power_state=ON in the spec (Nutanix v3 API)."""
        return self.update_vm(vm_uuid, {"power_state": "ON"})

    def shutdown_vm(self, vm_uuid: str) -> Dict[str, Any]:
        with self._client() as client:
            response = client.post(
                f"{self.base_url}/api/nutanix/v3/vms/{vm_uuid}/acpi_shutdown",
                json={},
            )
            response.raise_for_status()
            return response.json()

    def create_snapshot(self, vm_uuid: str, snapshot_name: str) -> Dict[str, Any]:
        """Create VM snapshot via Prism Central v3 vm_recovery_points API."""
        payload = {
            "metadata": {
                "kind": "vm_recovery_point",
            },
            "spec": {
                "name": snapshot_name,
                "resources": {
                    "parent_vm_reference": {
                        "kind": "vm",
                        "uuid": vm_uuid,
                    },
                    "recovery_point_type": "CRASH_CONSISTENT",
                },
            },
        }
        with self._client() as client:
            response = client.post(
                f"{self.base_url}/api/nutanix/v3/vm_recovery_points",
                json=payload,
            )
            try:
                response.raise_for_status()
            except Exception:
                body = response.text[:1000]
                logger.error("create_snapshot %s → %s %s", vm_uuid, response.status_code, body)
                raise RuntimeError(
                    f"Nutanix snapshot API returned {response.status_code}: {body}"
                )
            return response.json()

    def list_clusters(self, length: int = 100) -> List[Dict[str, Any]]:
        """Fetch cluster list from Prism Central."""
        with self._client() as client:
            response = client.post(
                f"{self.base_url}/api/nutanix/v3/clusters/list",
                json={"kind": "cluster", "length": length, "offset": 0},
            )
            response.raise_for_status()
            return response.json().get("entities", [])

    def list_hosts(self, page_size: int = 5000) -> List[Dict[str, Any]]:
        """Fetch all hosts/nodes from Prism Central using pagination."""
        all_entities: List[Dict[str, Any]] = []
        offset = 0
        with self._client() as client:
            while True:
                response = client.post(
                    f"{self.base_url}/api/nutanix/v3/hosts/list",
                    json={"kind": "host", "length": page_size, "offset": offset},
                )
                response.raise_for_status()
                data = response.json()
                entities = data.get("entities", [])
                all_entities.extend(entities)
                total = data.get("metadata", {}).get("total_matches", len(all_entities))
                if len(all_entities) >= total or not entities:
                    break
                offset += len(entities)
        return all_entities

    def get_cluster_stats(self) -> Dict[str, Dict]:
        """
        Query Prism Central groups API for real-time per-cluster metrics.
        Tries all known attribute name variants (dot and underscore) so it
        works across different Prism Central versions.
        Returns dict keyed by cluster UUID with raw attribute values.
        """
        payload = {
            "entity_type": "cluster",
            "group_member_attributes": [
                {"attribute": "cluster_name"},
                # Storage
                {"attribute": "storage.capacity_bytes"},
                {"attribute": "storage.usage_bytes"},
                {"attribute": "storage_capacity_bytes"},
                {"attribute": "storage_usage_bytes"},
                # Memory capacity
                {"attribute": "memory_capacity_bytes"},
                # Memory usage — hypervisor level
                {"attribute": "hypervisor.memory_usage_bytes"},
                {"attribute": "hypervisor_memory_usage_bytes"},
                # Memory usage ppm — basic (without HA)
                {"attribute": "hypervisor.memory_usage_ppm"},
                {"attribute": "hypervisor_memory_usage_ppm"},
                # Total memory usage including HA reservation
                {"attribute": "overall_memory_usage_ppm"},
                {"attribute": "memory_usage_ppm"},
                {"attribute": "total_memory_usage_ppm"},
                # CPU capacity + usage
                {"attribute": "cpu_capacity_hz"},
                {"attribute": "hypervisor.cpu_usage_ppm"},
                {"attribute": "hypervisor_cpu_usage_ppm"},
                # IOPS
                {"attribute": "controller.num_iops"},
                {"attribute": "controller_num_iops"},
                {"attribute": "controller.num_io"},
                # IO Latency (microseconds)
                {"attribute": "controller.avg_io_latency_usecs"},
                {"attribute": "controller_avg_io_latency_usecs"},
                {"attribute": "controller.io_latency_us"},
                {"attribute": "num_nodes"},
            ],
        }
        with self._client() as client:
            response = client.post(
                f"{self.base_url}/api/nutanix/v3/groups",
                json=payload,
            )
            response.raise_for_status()
            data = response.json()

        result: Dict[str, Any] = {}
        for group in data.get("group_results", []):
            for entity in group.get("entity_results", []):
                entity_id = entity.get("entity_id", "")
                if not entity_id:
                    continue
                stats: Dict[str, Any] = {}
                for d in entity.get("data", []):
                    name = d.get("name", "")
                    values = d.get("values", [])
                    if values and values[0].get("values"):
                        raw = values[0]["values"][0]
                        try:
                            stats[name] = float(raw)
                        except (TypeError, ValueError):
                            stats[name] = raw
                result[entity_id] = stats
                logger.info("Cluster stats [%s]: %s", entity_id, stats)
        return result

    def list_disks(self, page_size: int = 5000) -> List[Dict[str, Any]]:
        """Fetch all physical disk entities from Prism Central using pagination."""
        all_entities: List[Dict[str, Any]] = []
        offset = 0
        with self._client() as client:
            while True:
                response = client.post(
                    f"{self.base_url}/api/nutanix/v3/disks/list",
                    json={"kind": "disk", "length": page_size, "offset": offset},
                )
                response.raise_for_status()
                data = response.json()
                entities = data.get("entities", [])
                all_entities.extend(entities)
                total = data.get("metadata", {}).get("total_matches", len(all_entities))
                if len(all_entities) >= total or not entities:
                    break
                offset += len(entities)
        return all_entities

    def list_projects_nutanix(self, length: int = 100) -> List[Dict[str, Any]]:
        """Fetch project list from Prism Central."""
        with self._client() as client:
            response = client.post(
                f"{self.base_url}/api/nutanix/v3/projects/list",
                json={"kind": "project", "length": length, "offset": 0},
            )
            response.raise_for_status()
            return response.json().get("entities", [])

    def test_connection(self) -> bool:
        """Test connectivity to Prism Central."""
        try:
            with self._client() as client:
                response = client.post(
                    f"{self.base_url}/api/nutanix/v3/vms/list",
                    json={"kind": "vm", "length": 1, "offset": 0},
                )
                return response.status_code == 200
        except Exception:
            return False


def make_nutanix_client(
    url: str,
    username: str,
    password: str,
    project: Optional[str] = None,
) -> "NutanixClient":
    """Factory that reads NUTANIX_SSL_VERIFY from app config."""
    from app.core.config import settings
    return NutanixClient(
        url=url,
        username=username,
        password=password,
        project=project,
        ssl_verify=settings.NUTANIX_SSL_VERIFY,
    )


def parse_vm_inventory(entity: Dict[str, Any], endpoint_id: str) -> Dict[str, Any]:
    """Parse a Nutanix VM entity into our inventory format."""
    metadata = entity.get("metadata", {})
    spec = entity.get("spec", {})
    status = entity.get("status", {})
    resources = status.get("resources", spec.get("resources", {}))

    # Parse disks
    disks = []
    for disk in resources.get("disk_list", []):
        disk_size = disk.get("disk_size_bytes", 0)
        disks.append({
            "disk_size_gb": round(disk_size / (1024 ** 3), 2),
            "device_type": disk.get("device_properties", {}).get("device_type", "DISK"),
            "adapter_type": disk.get("device_properties", {}).get("disk_address", {}).get("adapter_type", "SCSI"),
            "index": disk.get("device_properties", {}).get("disk_address", {}).get("device_index", 0),
        })

    # Parse NICs
    nics = []
    for nic in resources.get("nic_list", []):
        nic_info = {
            "mac_address": nic.get("mac_address", ""),
            "subnet_name": nic.get("subnet_reference", {}).get("name", ""),
            "ip_addresses": [],
        }
        for ep in nic.get("ip_endpoint_list", []):
            if ep.get("ip"):
                nic_info["ip_addresses"].append(ep["ip"])
        nics.append(nic_info)

    # Gather IPs
    ip_addresses = []
    for nic in nics:
        ip_addresses.extend(nic.get("ip_addresses", []))

    # Project info
    project_ref = metadata.get("project_reference", {})
    project_name = project_ref.get("name", None)

    return {
        "endpoint_id": endpoint_id,
        "vm_uuid": metadata.get("uuid", ""),
        "vm_name": spec.get("name", status.get("name", "Unknown")),
        "project": project_name,
        "num_vcpus": resources.get("num_vcpus_per_socket", 1),
        "num_sockets": resources.get("num_sockets", 1),
        "memory_mb": resources.get("memory_size_mib", 1024),
        "disks": disks,
        "nics": nics,
        "power_state": resources.get("power_state", "UNKNOWN"),
        "ip_addresses": ip_addresses,
        "os_type": resources.get("guest_os_id", None),
        "cluster": spec.get("cluster_reference", {}).get("name", None),
    }
