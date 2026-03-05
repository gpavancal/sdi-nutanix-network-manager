import axios from 'axios'
import type {
  Endpoint, VMInventory, Threshold, Thread,
  Message, LogEntry, ChangeRequest,
  Schedule, Insight, WebhookConfig, AppSettings,
  AuthUser, ADConfig, ClusterSummary, ProjectSummary,
} from '../types'

const api = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
})

// Attach JWT token to every request
api.interceptors.request.use(config => {
  const token = localStorage.getItem('auth_token')
  if (token) {
    config.headers = config.headers ?? {}
    config.headers['Authorization'] = `Bearer ${token}`
  }
  return config
})

// Normalise error messages so components can display api.error.message directly
// Also handle 401 — clear token and redirect to login
api.interceptors.response.use(
  res => res,
  err => {
    if (err?.response?.status === 401) {
      localStorage.removeItem('auth_token')
      if (!window.location.pathname.startsWith('/login')) {
        window.location.href = '/login'
      }
    }
    const detail = err?.response?.data?.detail
    if (detail) {
      err.message = Array.isArray(detail)
        ? detail.map((d: { msg?: string }) => d.msg || JSON.stringify(d)).join('; ')
        : String(detail)
    }
    return Promise.reject(err)
  },
)

// ─── Endpoints ─────────────────────────────────────────────────────────────────
export const endpointsApi = {
  list: () => api.get<Endpoint[]>('/endpoints').then(r => r.data),
  get: (id: string) => api.get<Endpoint>(`/endpoints/${id}`).then(r => r.data),
  create: (data: Partial<Endpoint> & { password: string }) =>
    api.post<Endpoint>('/endpoints', data).then(r => r.data),
  update: (id: string, data: Partial<Endpoint>) =>
    api.put<Endpoint>(`/endpoints/${id}`, data).then(r => r.data),
  delete: (id: string) => api.delete(`/endpoints/${id}`).then(r => r.data),
  sync: (id: string) => api.post(`/endpoints/${id}/sync`).then(r => r.data),
  test: (id: string) => api.post<{ connected: boolean }>(`/endpoints/${id}/test`).then(r => r.data),
  listVMs: (id: string, project?: string, search?: string) =>
    api.get<VMInventory[]>(`/endpoints/${id}/vms`, { params: { project, search } }).then(r => r.data),
  listThresholds: (id: string) =>
    api.get<Threshold[]>(`/endpoints/${id}/thresholds`).then(r => r.data),
  createThreshold: (id: string, data: Omit<Threshold, 'id' | 'created_at'>) =>
    api.post<Threshold>(`/endpoints/${id}/thresholds`, data).then(r => r.data),
  updateThreshold: (endpointId: string, thresholdId: string, data: Partial<Threshold>) =>
    api.put<Threshold>(`/endpoints/${endpointId}/thresholds/${thresholdId}`, data).then(r => r.data),
  deleteThreshold: (endpointId: string, thresholdId: string) =>
    api.delete(`/endpoints/${endpointId}/thresholds/${thresholdId}`).then(r => r.data),
}

// ─── VMs ───────────────────────────────────────────────────────────────────────
export const vmsApi = {
  search: (q?: string, endpointId?: string, project?: string) =>
    api.get<VMInventory[]>('/vms/search', { params: { q, endpoint_id: endpointId, project } }).then(r => r.data),
  get: (vmUuid: string, endpointId?: string) =>
    api.get<VMInventory>(`/vms/${vmUuid}`, { params: { endpoint_id: endpointId } }).then(r => r.data),
}

// ─── Threads ───────────────────────────────────────────────────────────────────
export const threadsApi = {
  list: () => api.get<Thread[]>('/threads').then(r => r.data),
  get: (id: string) => api.get<Thread>(`/threads/${id}`).then(r => r.data),
  create: (data: Partial<Thread>) => api.post<Thread>('/threads', data).then(r => r.data),
  update: (id: string, data: Partial<Thread>) =>
    api.put<Thread>(`/threads/${id}`, data).then(r => r.data),
  delete: (id: string) => api.delete(`/threads/${id}`).then(r => r.data),
  getMessages: (id: string) => api.get<Message[]>(`/threads/${id}/messages`).then(r => r.data),
  getLogs: (id: string) => api.get<LogEntry[]>(`/threads/${id}/logs`).then(r => r.data),
  getChanges: (id: string) => api.get<ChangeRequest[]>(`/threads/${id}/changes`).then(r => r.data),
}

// ─── Chat ──────────────────────────────────────────────────────────────────────
export const chatApi = {
  send: (threadId: string, message: string) =>
    api.post<{ message: string; change_request_id?: string }>(
      `/chat/${threadId}`,
      { message }
    ).then(r => r.data),
  approve: (threadId: string, changeId: string) =>
    api.post(`/chat/${threadId}/changes/${changeId}/approve`).then(r => r.data),
  reject: (threadId: string, changeId: string) =>
    api.post(`/chat/${threadId}/changes/${changeId}/reject`).then(r => r.data),
  rollback: (threadId: string, changeId: string, pin?: string) =>
    api.post(`/chat/${threadId}/changes/${changeId}/rollback`, { pin }).then(r => r.data),
  day2Op: (threadId: string, operation: string, snapshotName?: string) =>
    api.post(`/chat/${threadId}/day2`, { operation, snapshot_name: snapshotName }).then(r => r.data),
}

// ─── Schedules ─────────────────────────────────────────────────────────────────
export const schedulesApi = {
  list: () => api.get<Schedule[]>('/schedules').then(r => r.data),
  create: (data: Omit<Schedule, 'id' | 'created_at' | 'last_run_at' | 'last_run_status' | 'last_run_result' | 'next_run_at'>) =>
    api.post<Schedule>('/schedules', data).then(r => r.data),
  update: (id: string, data: Partial<Schedule>) =>
    api.put<Schedule>(`/schedules/${id}`, data).then(r => r.data),
  delete: (id: string) => api.delete(`/schedules/${id}`).then(r => r.data),
  runNow: (id: string) => api.post(`/schedules/${id}/run-now`).then(r => r.data),
}

// ─── Insights ──────────────────────────────────────────────────────────────────
export const insightsApi = {
  list: (params?: { endpoint_id?: string; severity?: string; dismissed?: boolean }) =>
    api.get<Insight[]>('/insights', { params }).then(r => r.data),
  count: () => api.get<{ total: number }>('/insights/count').then(r => r.data),
  dismiss: (id: string) => api.post<Insight>(`/insights/${id}/dismiss`).then(r => r.data),
  scan: (endpointId?: string) =>
    api.post('/insights/scan', null, { params: { endpoint_id: endpointId } }).then(r => r.data),
  chat: (endpointId: string, message: string, history: { role: string; content: string }[]) =>
    api.post<{ message: string }>('/insights/chat', { endpoint_id: endpointId, message, history }).then(r => r.data),
}

// ─── Webhooks ──────────────────────────────────────────────────────────────────
export const webhooksApi = {
  list: () => api.get<WebhookConfig[]>('/webhooks').then(r => r.data),
  create: (data: Omit<WebhookConfig, 'id' | 'created_at'>) =>
    api.post<WebhookConfig>('/webhooks', data).then(r => r.data),
  update: (id: string, data: Partial<WebhookConfig>) =>
    api.put<WebhookConfig>(`/webhooks/${id}`, data).then(r => r.data),
  delete: (id: string) => api.delete(`/webhooks/${id}`).then(r => r.data),
  test: (id: string) => api.post(`/webhooks/${id}/test`).then(r => r.data),
}

// ─── App Settings ──────────────────────────────────────────────────────────────
export const appSettingsApi = {
  get: () => api.get<AppSettings>('/settings').then(r => r.data),
  update: (data: {
    require_pin_for_apply?: boolean
    approval_pin?: string
    clear_pin?: boolean
    insights_scan_interval_hours?: number
  }) => api.put<AppSettings>('/settings', data).then(r => r.data),
  verifyPin: (pin: string) =>
    api.post<{ valid: boolean }>('/settings/verify-pin', { pin }).then(r => r.data),
}

// ─── Auth ──────────────────────────────────────────────────────────────────────
export const authApi = {
  login: (username: string, password: string) => {
    const form = new URLSearchParams()
    form.append('username', username)
    form.append('password', password)
    return api.post<{ access_token: string; token_type: string; user: AuthUser }>(
      '/auth/login', form,
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    ).then(r => r.data)
  },
  me: () => api.get<AuthUser>('/auth/me').then(r => r.data),
  changePassword: (current_password: string, new_password: string) =>
    api.post('/auth/change-password', { current_password, new_password }).then(r => r.data),
  getADConfig: () => api.get<ADConfig>('/auth/ad-config').then(r => r.data),
  updateADConfig: (data: Partial<ADConfig> & { bind_password?: string }) =>
    api.put<ADConfig>('/auth/ad-config', data).then(r => r.data),
  testADConfig: () => api.post<{ connected: boolean; message: string }>('/auth/ad-config/test').then(r => r.data),
}

// ─── Users ─────────────────────────────────────────────────────────────────────
export const usersApi = {
  list: () => api.get<AuthUser[]>('/users').then(r => r.data),
  create: (data: { username: string; email?: string; full_name?: string; password?: string; role: string; must_change_password?: boolean }) =>
    api.post<AuthUser>('/users', data).then(r => r.data),
  update: (id: string, data: { role?: string; is_active?: boolean; email?: string; full_name?: string; must_change_password?: boolean; new_password?: string }) =>
    api.put<AuthUser>(`/users/${id}`, data).then(r => r.data),
  delete: (id: string) => api.delete(`/users/${id}`).then(r => r.data),
}

// ─── Infrastructure ────────────────────────────────────────────────────────────
export const infrastructureApi = {
  clusters: (endpointId: string) =>
    api.get<ClusterSummary[]>(`/infrastructure/${endpointId}/clusters`).then(r => r.data),
  projects: (endpointId: string) =>
    api.get<ProjectSummary[]>(`/infrastructure/${endpointId}/projects`).then(r => r.data),
}

// ─── Export ────────────────────────────────────────────────────────────────────
export const exportApi = {
  changesUrl: (threadId?: string) =>
    `/api/export/changes.csv${threadId ? `?thread_id=${threadId}` : ''}`,
  logsUrl: (threadId?: string) =>
    `/api/export/logs.csv${threadId ? `?thread_id=${threadId}` : ''}`,
}

export default api
