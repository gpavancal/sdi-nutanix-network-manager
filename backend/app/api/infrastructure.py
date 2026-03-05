"""
Infrastructure API — cluster and project dashboards pulled live from Nutanix Prism Central,
enriched with VM inventory data from the local database.
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from typing import List, Dict, Any
import logging

from app.database import get_db
from app.models.models import Endpoint, VMInventory
from app.services.nutanix import make_nutanix_client
from app.api.deps import get_current_user

router = APIRouter(prefix="/infrastructure", tags=["infrastructure"])
logger = logging.getLogger(__name__)


# ─── Helpers ─────────────────────────────────────────────────────────────────

def _software_version(sw_map: Dict, *keys: str) -> str:
    """Extract version string from Nutanix software_map for the first matching key."""
    for key in keys:
        entry = sw_map.get(key, {})
        if isinstance(entry, dict) and entry.get("version"):
            return entry["version"]
    return ""


def _build_vm_by_cluster(vms) -> Dict[str, Dict]:
    """Aggregate VMInventory rows keyed by cluster name."""
    agg: Dict[str, Dict] = {}
    for vm in vms:
        key = vm.cluster or "__unknown__"
        if key not in agg:
            agg[key] = {"vm_on": 0, "vm_off": 0, "allocated_vcpus": 0,
                        "allocated_memory_mib": 0, "total_disk_gb": 0.0}
        a = agg[key]
        disk_gb = sum(d.get("disk_size_gb", 0) for d in (vm.disks or []))
        if vm.power_state == "ON":
            a["vm_on"] += 1
            a["allocated_vcpus"] += vm.num_vcpus * vm.num_sockets
            a["allocated_memory_mib"] += vm.memory_mb
        else:
            a["vm_off"] += 1
        a["total_disk_gb"] += disk_gb
    return agg


def _build_vm_by_project(vms) -> Dict[str, Dict]:
    """Aggregate VMInventory rows keyed by project name."""
    agg: Dict[str, Dict] = {}
    for vm in vms:
        key = vm.project or "__unassigned__"
        if key not in agg:
            agg[key] = {"vm_on": 0, "vm_off": 0, "total_vcpus": 0,
                        "total_memory_mib": 0, "total_disk_gb": 0.0, "clusters": set()}
        a = agg[key]
        a["total_vcpus"] += vm.num_vcpus * vm.num_sockets
        a["total_memory_mib"] += vm.memory_mb
        a["total_disk_gb"] += sum(d.get("disk_size_gb", 0) for d in (vm.disks or []))
        if vm.power_state == "ON":
            a["vm_on"] += 1
        else:
            a["vm_off"] += 1
        if vm.cluster:
            a["clusters"].add(vm.cluster)
    return agg


# ─── Cluster endpoint ─────────────────────────────────────────────────────────

@router.get("/{endpoint_id}/clusters")
async def get_clusters(
    endpoint_id: str,
    db: AsyncSession = Depends(get_db),
    _=Depends(get_current_user),
) -> List[Dict[str, Any]]:
    """
    Return per-cluster summary: node count, physical CPU/RAM, allocated resources
    from running VMs, AOS/NCC version, enabled features.
    """
    ep_result = await db.execute(select(Endpoint).where(Endpoint.id == endpoint_id))
    endpoint = ep_result.scalar_one_or_none()
    if not endpoint:
        raise HTTPException(status_code=404, detail="Endpoint not found")

    try:
        client = make_nutanix_client(endpoint.url, endpoint.username, endpoint.password)
        clusters_raw = client.list_clusters()

        # ── Groups API: real-time stats (same source as Prism Central UI) ──────
        cluster_stats: Dict[str, Dict] = {}
        try:
            cluster_stats = client.get_cluster_stats()
        except Exception as e:
            logger.warning("Could not fetch cluster stats via groups API (non-fatal): %s", e)

        # ── Hosts API: node count, CPU cores, CPU models, hypervisor types ─────
        hosts_raw: List[Dict] = []
        try:
            hosts_raw = client.list_hosts()
        except Exception as e:
            logger.warning("Could not fetch hosts (non-fatal): %s", e)

        host_by_cluster: Dict[str, Dict] = {}
        for h in hosts_raw:
            h_status = h.get("status", {})
            h_res = h_status.get("resources", {})
            cl_ref = (h_status.get("cluster_reference") or
                      h.get("metadata", {}).get("cluster_reference") or {})
            cl_uuid = cl_ref.get("uuid", "")
            if not cl_uuid:
                continue
            if cl_uuid not in host_by_cluster:
                host_by_cluster[cl_uuid] = {
                    "node_count": 0, "total_cpu_cores": 0,
                    "total_memory_mib": 0, "cpu_models": set(), "hypervisor_types": set(),
                }
            a = host_by_cluster[cl_uuid]
            a["node_count"] += 1
            a["total_cpu_cores"] += h_res.get("num_cpu_sockets", 1) * h_res.get("num_cpu_cores", 1)
            a["total_memory_mib"] += h_res.get("memory_capacity_mib", 0)
            if h_res.get("cpu_model"):
                a["cpu_models"].add(h_res["cpu_model"])
            ht = (h_res.get("hypervisor") or {}).get("hypervisor_type", "")
            if ht:
                a["hypervisor_types"].add(ht)

        # ── VM inventory per cluster (for VM counts and provisioned disk) ──────
        vm_result = await db.execute(
            select(VMInventory).where(VMInventory.endpoint_id == endpoint_id)
        )
        vms = vm_result.scalars().all()
        vm_by_cluster = _build_vm_by_cluster(vms)

        results = []
        for cl in clusters_raw:
            cl_meta = cl.get("metadata", {})
            cl_uuid = cl_meta.get("uuid", "")
            cl_status = cl.get("status", {})
            cl_res = cl_status.get("resources", {})
            cl_cfg = cl_res.get("config", {})
            name = cl_status.get("name", "Unknown")

            sw_map = cl_cfg.get("software_map", {})
            aos_version = _software_version(sw_map, "NOS", "AOS")
            ncc_version = _software_version(sw_map, "NCC")
            func_list = cl_cfg.get("cluster_function_list", [])
            external_ip = cl_res.get("network", {}).get("external_ip", "")

            hn_list = cl_res.get("nodes", {}).get("hypervisor_server_list", [])
            h_agg = host_by_cluster.get(cl_uuid, {})
            node_count = h_agg.get("node_count") or len(hn_list)
            total_cpu_cores = h_agg.get("total_cpu_cores", 0)
            cpu_models = list(h_agg.get("cpu_models", set()))
            hypervisor_types = list(h_agg.get("hypervisor_types", set()))
            if not hypervisor_types:
                hypervisor_types = list({n.get("hypervisor_type", "") for n in hn_list
                                         if n.get("hypervisor_type")})

            # ── Real-time stats from groups API ───────────────────────────────
            stats = cluster_stats.get(cl_uuid, {})
            GiB = 1024 ** 3

            def _pick(*keys: str, default: float = 0.0) -> float:
                """Return first non-zero value from stats for the given key variants."""
                for k in keys:
                    v = stats.get(k)
                    if v:
                        try:
                            return float(v)
                        except (TypeError, ValueError):
                            pass
                return default

            # Underscore variants come first — confirmed by groups API inspection
            storage_capacity_gib = round(_pick("storage.capacity_bytes", "storage_capacity_bytes") / GiB, 2)
            storage_used_gib     = round(_pick("storage.usage_bytes", "storage_usage_bytes") / GiB, 2)
            memory_capacity_gib  = round(_pick("memory_capacity_bytes") / GiB, 1)
            mem_used_bytes = _pick("hypervisor_memory_usage_bytes", "hypervisor.memory_usage_bytes",
                                   "controller.memory_usage_bytes")
            memory_used_gib = round(mem_used_bytes / GiB, 1)
            cpu_capacity_hz  = _pick("cpu_capacity_hz")
            cpu_usage_ppm    = _pick("hypervisor_cpu_usage_ppm", "hypervisor.cpu_usage_ppm")
            memory_usage_ppm = _pick("overall_memory_usage_ppm",
                                     "hypervisor_memory_usage_ppm", "hypervisor.memory_usage_ppm",
                                     "total_memory_usage_ppm", "memory_usage_ppm")
            iops             = _pick("controller_num_iops", "controller.num_iops", "controller.num_io")
            io_latency_us    = _pick("controller_avg_io_latency_usecs", "controller.avg_io_latency_usecs",
                                     "controller.io_latency_us")

            # Fallback memory capacity to hosts aggregation if groups API returned 0
            if memory_capacity_gib == 0:
                memory_capacity_gib = round(h_agg.get("total_memory_mib", 0) / 1024, 1)

            vm_agg = vm_by_cluster.get(name, {})

            results.append({
                "uuid": cl_uuid,
                "name": name,
                "external_ip": external_ip,
                "aos_version": aos_version,
                "ncc_version": ncc_version,
                "node_count": node_count,
                "functions": func_list,
                "hypervisor_types": hypervisor_types,
                "cpu_models": cpu_models,
                "total_cpu_cores": total_cpu_cores,
                # Real-time Prism Central values
                "storage_capacity_gib": storage_capacity_gib,
                "storage_used_gib":     storage_used_gib,
                "memory_capacity_gib":  memory_capacity_gib,
                "memory_used_gib":      memory_used_gib,
                "cpu_capacity_hz":      cpu_capacity_hz,
                "cpu_usage_ppm":        cpu_usage_ppm,
                "memory_usage_ppm":     memory_usage_ppm,
                "iops":                 round(iops),
                "io_latency_ms":        round(io_latency_us / 1000, 2) if io_latency_us else 0,
                # Inventory-derived (kept for VM counts / provisioned disk)
                "total_memory_gb":       round(h_agg.get("total_memory_mib", 0) / 1024, 1),
                "total_storage_gb":      storage_capacity_gib / 1.024 if storage_capacity_gib else 0,
                "allocated_vcpus":       vm_agg.get("allocated_vcpus", 0),
                "allocated_memory_gb":   round(vm_agg.get("allocated_memory_mib", 0) / 1024, 1),
                "vm_on":     vm_agg.get("vm_on", 0),
                "vm_off":    vm_agg.get("vm_off", 0),
                "vm_total":  vm_agg.get("vm_on", 0) + vm_agg.get("vm_off", 0),
                "total_disk_gb": round(vm_agg.get("total_disk_gb", 0.0), 1),
            })

        # Sort: non-PRISM_CENTRAL clusters first, then by vm_total desc
        results.sort(key=lambda c: (
            "PRISM_CENTRAL" in c["functions"],
            -c["vm_total"],
        ))
        return results

    except HTTPException:
        raise
    except Exception as e:
        logger.error("infrastructure/clusters error for endpoint %s: %s", endpoint_id, e)
        raise HTTPException(status_code=502, detail=f"Failed to fetch cluster data: {e}")


# ─── Projects endpoint ────────────────────────────────────────────────────────

@router.get("/{endpoint_id}/projects")
async def get_projects(
    endpoint_id: str,
    db: AsyncSession = Depends(get_db),
    _=Depends(get_current_user),
) -> List[Dict[str, Any]]:
    """
    Return per-project summary: VM counts, resource allocation from inventory,
    and quota limits from Nutanix project definitions.
    """
    ep_result = await db.execute(select(Endpoint).where(Endpoint.id == endpoint_id))
    endpoint = ep_result.scalar_one_or_none()
    if not endpoint:
        raise HTTPException(status_code=404, detail="Endpoint not found")

    try:
        client = make_nutanix_client(endpoint.url, endpoint.username, endpoint.password)
        projects_raw = client.list_projects_nutanix()

        vm_result = await db.execute(
            select(VMInventory).where(VMInventory.endpoint_id == endpoint_id)
        )
        vms = vm_result.scalars().all()
        vm_by_project = _build_vm_by_project(vms)

        results = []
        seen_names = set()

        for proj in projects_raw:
            p_meta = proj.get("metadata", {})
            p_uuid = p_meta.get("uuid", "")
            p_status = proj.get("status", {})
            p_name = p_status.get("name", "Unknown")
            description = p_status.get("description", "")

            p_res = p_status.get("resources", {})

            # Resource quotas from resource_domain
            quota_vcpus = quota_memory_gb = quota_storage_gb = None
            for res in (p_res.get("resource_domain") or {}).get("resources", []):
                rtype = res.get("resource_type", "")
                limit = res.get("limit") or 0
                if limit <= 0:
                    continue
                if rtype == "VCPUS":
                    quota_vcpus = int(limit)
                elif rtype == "MEMORY":
                    quota_memory_gb = round(limit / 1024, 1)          # MiB → GB
                elif rtype == "STORAGE":
                    quota_storage_gb = round(limit / (1024 ** 3), 1)  # bytes → GB

            cluster_refs = p_res.get("cluster_reference_list", [])
            cluster_names = [cr.get("name", "") for cr in cluster_refs if cr.get("name")]

            vm_agg = vm_by_project.get(p_name, {})
            vm_clusters = list(vm_agg.get("clusters", set()))

            seen_names.add(p_name)
            results.append({
                "uuid": p_uuid,
                "name": p_name,
                "description": description,
                "vm_on": vm_agg.get("vm_on", 0),
                "vm_off": vm_agg.get("vm_off", 0),
                "vm_total": vm_agg.get("vm_on", 0) + vm_agg.get("vm_off", 0),
                "total_vcpus": vm_agg.get("total_vcpus", 0),
                "total_memory_gb": round(vm_agg.get("total_memory_mib", 0) / 1024, 1),
                "total_disk_gb": round(vm_agg.get("total_disk_gb", 0), 1),
                "clusters": cluster_names or vm_clusters,
                "quota_vcpus": quota_vcpus,
                "quota_memory_gb": quota_memory_gb,
                "quota_storage_gb": quota_storage_gb,
            })

        # Add a catch-all for VMs with no project assigned
        unassigned = vm_by_project.get("__unassigned__", {})
        if unassigned.get("vm_on", 0) + unassigned.get("vm_off", 0) > 0:
            results.append({
                "uuid": "",
                "name": "No Project",
                "description": "VMs not assigned to any Nutanix project",
                "vm_on": unassigned["vm_on"],
                "vm_off": unassigned["vm_off"],
                "vm_total": unassigned["vm_on"] + unassigned["vm_off"],
                "total_vcpus": unassigned.get("total_vcpus", 0),
                "total_memory_gb": round(unassigned.get("total_memory_mib", 0) / 1024, 1),
                "total_disk_gb": round(unassigned.get("total_disk_gb", 0), 1),
                "clusters": list(unassigned.get("clusters", set())),
                "quota_vcpus": None,
                "quota_memory_gb": None,
                "quota_storage_gb": None,
            })

        results.sort(key=lambda p: -p["vm_total"])
        return results

    except HTTPException:
        raise
    except Exception as e:
        logger.error("infrastructure/projects error for endpoint %s: %s", endpoint_id, e)
        raise HTTPException(status_code=502, detail=f"Failed to fetch project data: {e}")
