from pydantic import BaseModel, Field, PlainSerializer
from typing import Annotated, Optional, List, Dict, Any
from datetime import datetime


def _utc_iso(v: datetime) -> str:
    """Serialize a naive-UTC datetime as an ISO 8601 string with explicit Z suffix.
    Browsers (and date-fns) then parse it as UTC instead of as local time."""
    return v.strftime('%Y-%m-%dT%H:%M:%SZ')


# Use this type for every datetime field in *Response* schemas so the JSON
# payload always carries an unambiguous UTC marker.
UTCDatetime = Annotated[
    datetime,
    PlainSerializer(_utc_iso, return_type=str, when_used='json'),
]


# ─── Endpoint Schemas ──────────────────────────────────────────────────────────

class EndpointCreate(BaseModel):
    name: str
    url: str
    username: str
    password: str
    project: Optional[str] = None
    sync_interval: int = 30


class EndpointUpdate(BaseModel):
    name: Optional[str] = None
    url: Optional[str] = None
    username: Optional[str] = None
    password: Optional[str] = None
    project: Optional[str] = None
    sync_interval: Optional[int] = None
    is_active: Optional[bool] = None


class EndpointResponse(BaseModel):
    id: str
    name: str
    url: str
    username: str
    project: Optional[str]
    sync_interval: int
    is_active: bool
    created_at: UTCDatetime

    model_config = {"from_attributes": True}


# ─── VM Inventory Schemas ──────────────────────────────────────────────────────

class VMInventoryResponse(BaseModel):
    id: str
    endpoint_id: str
    vm_uuid: str
    vm_name: str
    project: Optional[str]
    num_vcpus: int
    num_sockets: int
    memory_mb: int
    disks: List[Dict[str, Any]]
    nics: List[Dict[str, Any]]
    power_state: str
    ip_addresses: List[str]
    os_type: Optional[str]
    cluster: Optional[str]
    last_synced: UTCDatetime

    model_config = {"from_attributes": True}


# ─── Threshold Schemas ─────────────────────────────────────────────────────────

class ThresholdCreate(BaseModel):
    endpoint_id: str
    project: Optional[str] = "__global__"
    max_cpu_count: int = 16
    max_memory_gb: float = 64.0
    max_disk_gb: float = 500.0


class ThresholdUpdate(BaseModel):
    max_cpu_count: Optional[int] = None
    max_memory_gb: Optional[float] = None
    max_disk_gb: Optional[float] = None


class ThresholdResponse(BaseModel):
    id: str
    endpoint_id: str
    project: Optional[str]
    max_cpu_count: int
    max_memory_gb: float
    max_disk_gb: float
    created_at: UTCDatetime

    model_config = {"from_attributes": True}


# ─── Thread Schemas ────────────────────────────────────────────────────────────

class ThreadCreate(BaseModel):
    title: str
    vm_uuid: Optional[str] = None
    vm_name: Optional[str] = None
    endpoint_id: Optional[str] = None
    project: Optional[str] = None


class ThreadUpdate(BaseModel):
    title: Optional[str] = None
    status: Optional[str] = None
    vm_uuid: Optional[str] = None
    vm_name: Optional[str] = None
    endpoint_id: Optional[str] = None
    project: Optional[str] = None
    vm_uuids: Optional[List[Dict[str, str]]] = None  # [{vm_uuid, vm_name}, ...]


class ThreadResponse(BaseModel):
    id: str
    title: str
    vm_uuid: Optional[str]
    vm_name: Optional[str]
    vm_uuids: Optional[List[Dict[str, str]]] = None
    endpoint_id: Optional[str]
    project: Optional[str]
    status: str
    created_at: UTCDatetime
    updated_at: Optional[UTCDatetime]

    model_config = {"from_attributes": True}


# ─── Message Schemas ───────────────────────────────────────────────────────────

class MessageCreate(BaseModel):
    content: str
    role: str = "user"


class MessageResponse(BaseModel):
    id: str
    thread_id: str
    role: str
    content: str
    message_type: str
    metadata: Optional[Dict[str, Any]] = Field(default={}, validation_alias="metadata_")
    created_at: UTCDatetime

    model_config = {"from_attributes": True, "populate_by_name": True}


# ─── Change Request Schemas ────────────────────────────────────────────────────

class ChangeRequestResponse(BaseModel):
    id: str
    thread_id: str
    vm_uuid: str
    vm_name: Optional[str]
    change_type: str
    change_data: Dict[str, Any]
    terraform_code: Optional[str]
    status: str
    validation_notes: Optional[str]
    applied_result: Optional[str]
    created_at: UTCDatetime
    approved_at: Optional[UTCDatetime]
    applied_at: Optional[UTCDatetime]

    model_config = {"from_attributes": True}


# ─── Log Entry Schemas ─────────────────────────────────────────────────────────

class LogEntryResponse(BaseModel):
    id: str
    thread_id: str
    change_request_id: Optional[str]
    agent: str
    step: str
    status: str
    content: str
    created_at: UTCDatetime

    model_config = {"from_attributes": True}


# ─── Chat Request ──────────────────────────────────────────────────────────────

class ChatRequest(BaseModel):
    message: str


class DayTwoOpRequest(BaseModel):
    operation: str  # reboot, shutdown, power_on, snapshot
    snapshot_name: Optional[str] = None


# ─── Bulk VM Action ────────────────────────────────────────────────────────────

class BulkActionRequest(BaseModel):
    vm_uuids: List[str]
    endpoint_id: str
    operation: str          # reboot, shutdown, power_on
    snapshot_name_prefix: Optional[str] = None


class BulkActionResult(BaseModel):
    vm_uuid: str
    vm_name: Optional[str]
    success: bool
    message: str


class BulkActionResponse(BaseModel):
    results: List[BulkActionResult]
    succeeded: int
    failed: int


# ─── Schedule Schemas ──────────────────────────────────────────────────────────

class ScheduleCreate(BaseModel):
    endpoint_id: str
    vm_uuid: str
    vm_name: Optional[str] = None
    operation: str
    snapshot_name_prefix: Optional[str] = None
    cron_expr: str
    label: Optional[str] = None
    enabled: bool = True


class ScheduleUpdate(BaseModel):
    cron_expr: Optional[str] = None
    label: Optional[str] = None
    enabled: Optional[bool] = None
    snapshot_name_prefix: Optional[str] = None


class ScheduleResponse(BaseModel):
    id: str
    endpoint_id: str
    vm_uuid: str
    vm_name: Optional[str]
    operation: str
    snapshot_name_prefix: Optional[str]
    cron_expr: str
    label: Optional[str]
    enabled: bool
    last_run_at: Optional[UTCDatetime]
    last_run_status: Optional[str]
    last_run_result: Optional[str]
    next_run_at: Optional[UTCDatetime]
    created_at: UTCDatetime

    model_config = {"from_attributes": True}


# ─── Insight Schemas ───────────────────────────────────────────────────────────

class InsightResponse(BaseModel):
    id: str
    endpoint_id: str
    vm_uuid: Optional[str]
    vm_name: Optional[str]
    insight_type: str
    severity: str
    title: str
    message: str
    recommendation: Optional[str]
    dismissed: bool
    created_at: UTCDatetime

    model_config = {"from_attributes": True}


# ─── Webhook Schemas ───────────────────────────────────────────────────────────

class WebhookCreate(BaseModel):
    name: str
    url: str
    webhook_type: str = "generic"
    events: List[str] = []
    enabled: bool = True


class WebhookUpdate(BaseModel):
    name: Optional[str] = None
    url: Optional[str] = None
    webhook_type: Optional[str] = None
    events: Optional[List[str]] = None
    enabled: Optional[bool] = None


class WebhookResponse(BaseModel):
    id: str
    name: str
    url: str
    webhook_type: str
    events: List[str]
    enabled: bool
    created_at: UTCDatetime

    model_config = {"from_attributes": True}


# ─── App Settings Schemas ──────────────────────────────────────────────────────

class AppSettingsUpdate(BaseModel):
    require_pin_for_apply: Optional[bool] = None
    approval_pin: Optional[str] = None       # plain PIN; hashed server-side
    clear_pin: Optional[bool] = None
    insights_scan_interval_hours: Optional[int] = None


class AppSettingsResponse(BaseModel):
    require_pin_for_apply: bool
    has_pin: bool
    insights_scan_interval_hours: int


# ─── Rollback Request ──────────────────────────────────────────────────────────

class RollbackRequest(BaseModel):
    pin: Optional[str] = None               # required if PIN is configured


# ─── Auth Schemas ──────────────────────────────────────────────────────────────

class UserResponse(BaseModel):
    id: str
    username: str
    email: Optional[str] = None
    full_name: Optional[str] = None
    role: str
    auth_type: str
    is_active: bool
    must_change_password: bool
    created_at: UTCDatetime

    model_config = {"from_attributes": True}


class LoginResponse(BaseModel):
    access_token: str
    token_type: str
    user: UserResponse


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


class UserCreate(BaseModel):
    username: str
    email: Optional[str] = None
    full_name: Optional[str] = None
    password: Optional[str] = None
    role: str = "viewer"
    must_change_password: bool = True


class UserUpdate(BaseModel):
    email: Optional[str] = None
    full_name: Optional[str] = None
    role: Optional[str] = None
    is_active: Optional[bool] = None
    must_change_password: Optional[bool] = None
    new_password: Optional[str] = None


# ─── AD Config Schemas ──────────────────────────────────────────────────────────

class ADConfigResponse(BaseModel):
    id: str
    server_url: Optional[str] = None
    bind_dn: Optional[str] = None
    base_dn: Optional[str] = None
    user_search_filter: Optional[str] = None
    admin_group_dn: Optional[str] = None
    operator_group_dn: Optional[str] = None
    viewer_group_dn: Optional[str] = None
    default_role: Optional[str] = None
    enabled: bool

    model_config = {"from_attributes": True}


class ADConfigUpdate(BaseModel):
    server_url: Optional[str] = None
    bind_dn: Optional[str] = None
    bind_password: Optional[str] = None
    base_dn: Optional[str] = None
    user_search_filter: Optional[str] = None
    admin_group_dn: Optional[str] = None
    operator_group_dn: Optional[str] = None
    viewer_group_dn: Optional[str] = None
    default_role: Optional[str] = None
    enabled: Optional[bool] = None
