export interface Endpoint {
  id: string
  name: string
  url: string
  username: string
  project?: string
  sync_interval: number
  is_active: boolean
  created_at: string
}

export interface VMInventory {
  id: string
  endpoint_id: string
  vm_uuid: string
  vm_name: string
  project?: string
  num_vcpus: number
  num_sockets: number
  memory_mb: number
  disks: Disk[]
  nics: NIC[]
  power_state: string
  ip_addresses: string[]
  os_type?: string
  cluster?: string
  last_synced: string
}

export interface Disk {
  disk_size_gb: number
  device_type: string
  adapter_type: string
  index: number
}

export interface NIC {
  mac_address: string
  subnet_name: string
  ip_addresses: string[]
}

export interface Threshold {
  id: string
  endpoint_id: string
  project?: string
  max_cpu_count: number
  max_memory_gb: number
  max_disk_gb: number
  created_at: string
}

export interface Thread {
  id: string
  title: string
  vm_uuid?: string
  vm_name?: string
  vm_uuids?: Array<{ vm_uuid: string; vm_name: string }>
  endpoint_id?: string
  project?: string
  status: string
  created_at: string
  updated_at?: string
}

export interface Message {
  id: string
  thread_id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  message_type: string
  metadata?: Record<string, unknown>
  created_at: string
}

export interface LogEntry {
  id: string
  thread_id: string
  change_request_id?: string
  agent: 'chatbot' | 'supervisor' | 'iac' | 'system'
  step: string
  status: 'info' | 'success' | 'warning' | 'error' | 'pending'
  content: string
  created_at: string
}

export interface ChangeRequest {
  id: string
  thread_id: string
  vm_uuid: string
  vm_name?: string
  change_type: string
  change_data: Record<string, unknown>
  terraform_code?: string
  pre_change_state?: Record<string, unknown> | null
  status: 'pending' | 'validated' | 'approved' | 'rejected' | 'applying' | 'applied' | 'failed' | 'rolled_back'
  validation_notes?: string
  applied_result?: string
  created_at: string
  approved_at?: string
  applied_at?: string
}

export interface Schedule {
  id: string
  endpoint_id: string
  vm_uuid: string
  vm_name?: string
  operation: string
  snapshot_name_prefix?: string
  cron_expr: string
  label?: string
  enabled: boolean
  last_run_at?: string
  last_run_status?: string
  last_run_result?: string
  next_run_at?: string
  created_at: string
}

export interface Insight {
  id: string
  endpoint_id: string
  vm_uuid?: string
  vm_name?: string
  insight_type: string
  severity: 'info' | 'warning' | 'critical'
  title: string
  message: string
  recommendation?: string
  dismissed: boolean
  created_at: string
}

export interface WebhookConfig {
  id: string
  name: string
  url: string
  webhook_type: 'slack' | 'teams' | 'generic'
  events: string[]
  enabled: boolean
  created_at: string
}

export interface AppSettings {
  require_pin_for_apply: boolean
  has_pin: boolean
  insights_scan_interval_hours: number
}

export interface AuthUser {
  id: string
  username: string
  email?: string
  full_name?: string
  role: 'admin' | 'operator' | 'viewer'
  auth_type: 'local' | 'ldap'
  is_active: boolean
  must_change_password: boolean
  created_at: string
}

export interface ClusterSummary {
  uuid: string
  name: string
  external_ip: string
  aos_version: string
  ncc_version: string
  node_count: number
  functions: string[]
  hypervisor_types: string[]
  cpu_models: string[]
  total_cpu_cores: number
  // Real-time Prism Central stats (from groups API)
  storage_capacity_gib: number
  storage_used_gib: number
  memory_capacity_gib: number
  memory_used_gib: number
  cpu_capacity_hz: number
  cpu_usage_ppm: number
  memory_usage_ppm: number
  iops: number
  io_latency_ms: number
  // Inventory-derived
  total_memory_gb: number
  total_storage_gb: number
  allocated_vcpus: number
  allocated_memory_gb: number
  vm_on: number
  vm_off: number
  vm_total: number
  total_disk_gb: number
}

export interface ProjectSummary {
  uuid: string
  name: string
  description: string
  vm_on: number
  vm_off: number
  vm_total: number
  total_vcpus: number
  total_memory_gb: number
  total_disk_gb: number
  clusters: string[]
  quota_vcpus: number | null
  quota_memory_gb: number | null
  quota_storage_gb: number | null
}

export interface ADConfig {
  id: string
  server_url?: string
  bind_dn?: string
  base_dn?: string
  user_search_filter?: string
  admin_group_dn?: string
  operator_group_dn?: string
  viewer_group_dn?: string
  default_role?: string
  enabled: boolean
}

