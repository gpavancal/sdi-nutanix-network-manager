import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Server, Plus, Trash2, Edit2, RefreshCw, CheckCircle,
  XCircle, Loader2, Shield, ChevronDown, ChevronUp,
  Eye, EyeOff, Settings, AlertTriangle, Wifi,
  Bell, Lock, Download,
} from 'lucide-react'
import { clsx } from 'clsx'
import { endpointsApi, webhooksApi, appSettingsApi, exportApi, usersApi, authApi } from '../api/client'
import type { Endpoint, Threshold, WebhookConfig, AppSettings, AuthUser, ADConfig } from '../types'
import { useAuth, useIsAdmin } from '../contexts/AuthContext'

// ─── Endpoint Form ─────────────────────────────────────────────────────────────

function EndpointForm({
  initial,
  onSave,
  onCancel,
}: {
  initial?: Partial<Endpoint & { password: string }>
  onSave: (data: Partial<Endpoint> & { password: string }) => void
  onCancel: () => void
}) {
  const [form, setForm] = useState({
    name: initial?.name || '',
    url: initial?.url || '',
    username: initial?.username || '',
    password: '',
    project: initial?.project || '',
    sync_interval: initial?.sync_interval || 30,
  })
  const [showPw, setShowPw] = useState(false)

  const set = (k: string, v: string | number) => setForm(f => ({ ...f, [k]: v }))

  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="col-span-2 sm:col-span-1">
        <label className="label">Endpoint Name *</label>
        <input className="input" value={form.name} onChange={e => set('name', e.target.value)} placeholder="Production PC" />
      </div>
      <div className="col-span-2 sm:col-span-1">
        <label className="label">Prism Central URL *</label>
        <input className="input" value={form.url} onChange={e => set('url', e.target.value)} placeholder="https://prism-central.example.com:9440" />
      </div>
      <div>
        <label className="label">Username *</label>
        <input className="input" value={form.username} onChange={e => set('username', e.target.value)} placeholder="admin" />
      </div>
      <div>
        <label className="label">Password *</label>
        <div className="relative">
          <input
            className="input pr-8"
            type={showPw ? 'text' : 'password'}
            value={form.password}
            onChange={e => set('password', e.target.value)}
            placeholder={initial ? '(unchanged)' : 'Enter password'}
          />
          <button
            type="button"
            onClick={() => setShowPw(!showPw)}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
          >
            {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
      </div>
      <div>
        <label className="label">Project (Optional)</label>
        <input className="input" value={form.project} onChange={e => set('project', e.target.value)} placeholder="Default" />
      </div>
      <div>
        <label className="label">Sync Interval (minutes)</label>
        <input
          className="input"
          type="number"
          min={5}
          max={1440}
          value={form.sync_interval}
          onChange={e => set('sync_interval', parseInt(e.target.value) || 30)}
        />
      </div>
      <div className="col-span-2 flex gap-2 pt-1">
        <button onClick={() => onSave(form)} className="btn-primary">
          <CheckCircle size={14} />
          {initial ? 'Update Endpoint' : 'Add Endpoint'}
        </button>
        <button onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </div>
  )
}

// ─── Threshold Form ────────────────────────────────────────────────────────────

function ThresholdSection({ endpoint }: { endpoint: Endpoint }) {
  const qc = useQueryClient()
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<Threshold | null>(null)
  const [form, setForm] = useState({ project: '', max_cpu_count: 16, max_memory_gb: 64, max_disk_gb: 500 })

  const { data: thresholds = [] } = useQuery({
    queryKey: ['thresholds', endpoint.id],
    queryFn: () => endpointsApi.listThresholds(endpoint.id),
  })

  const createMutation = useMutation({
    mutationFn: () => endpointsApi.createThreshold(endpoint.id, {
      endpoint_id: endpoint.id,
      project: form.project || '__global__',
      max_cpu_count: form.max_cpu_count,
      max_memory_gb: form.max_memory_gb,
      max_disk_gb: form.max_disk_gb,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['thresholds', endpoint.id] })
      setShowForm(false)
      setEditing(null)
    },
  })

  const updateMutation = useMutation({
    mutationFn: (t: Threshold) =>
      endpointsApi.updateThreshold(endpoint.id, t.id, {
        max_cpu_count: form.max_cpu_count,
        max_memory_gb: form.max_memory_gb,
        max_disk_gb: form.max_disk_gb,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['thresholds', endpoint.id] })
      setEditing(null)
      setShowForm(false)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => endpointsApi.deleteThreshold(endpoint.id, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['thresholds', endpoint.id] }),
  })

  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-semibold text-slate-600 flex items-center gap-1">
          <Shield size={11} />
          Resource Thresholds
        </p>
        <button
          onClick={() => { setShowForm(true); setEditing(null); setForm({ project: '', max_cpu_count: 16, max_memory_gb: 64, max_disk_gb: 500 }) }}
          className="text-[10px] text-primary-600 hover:text-primary-700 font-medium flex items-center gap-1"
        >
          <Plus size={10} />
          Add Threshold
        </button>
      </div>

      {thresholds.length === 0 && !showForm && (
        <p className="text-xs text-slate-400 italic">No thresholds configured</p>
      )}

      {thresholds.map(t => (
        <div key={t.id} className="mb-1.5">
          {editing?.id === t.id ? (
            <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
              <ThresholdFormFields form={form} setForm={setForm} />
              <div className="flex gap-1.5 mt-2">
                <button onClick={() => updateMutation.mutate(t)} className="btn-primary text-xs py-1">Save</button>
                <button onClick={() => setEditing(null)} className="btn-secondary text-xs py-1">Cancel</button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 bg-slate-50 rounded-lg px-3 py-2">
              <div className="flex-1">
                <span className="text-[10px] font-medium text-slate-700">
                  {t.project === '__global__' ? '🌍 Global' : `📁 ${t.project}`}
                </span>
                <div className="flex gap-3 mt-0.5">
                  <span className="text-[10px] text-slate-500">CPU ≤ {t.max_cpu_count}</span>
                  <span className="text-[10px] text-slate-500">RAM ≤ {t.max_memory_gb}GB</span>
                  <span className="text-[10px] text-slate-500">Disk ≤ {t.max_disk_gb}GB</span>
                </div>
              </div>
              <button onClick={() => { setEditing(t); setShowForm(true); setForm({ project: t.project || '', max_cpu_count: t.max_cpu_count, max_memory_gb: t.max_memory_gb, max_disk_gb: t.max_disk_gb }) }} className="text-slate-400 hover:text-primary-600 transition-colors">
                <Edit2 size={11} />
              </button>
              <button onClick={() => deleteMutation.mutate(t.id)} className="text-slate-400 hover:text-red-500 transition-colors">
                <Trash2 size={11} />
              </button>
            </div>
          )}
        </div>
      ))}

      {showForm && !editing && (
        <div className="bg-slate-50 rounded-lg p-3 border border-slate-200 mt-2">
          <div className="mb-2">
            <label className="label">Project (leave blank for global)</label>
            <input
              className="input"
              value={form.project}
              onChange={e => setForm(f => ({ ...f, project: e.target.value }))}
              placeholder="__global__ or project name"
            />
          </div>
          <ThresholdFormFields form={form} setForm={setForm} />
          <div className="flex gap-1.5 mt-2">
            <button onClick={() => createMutation.mutate()} className="btn-primary text-xs py-1">
              Save Threshold
            </button>
            <button onClick={() => setShowForm(false)} className="btn-secondary text-xs py-1">Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}

function ThresholdFormFields({ form, setForm }: { form: any; setForm: any }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      <div>
        <label className="label">Max vCPUs</label>
        <input type="number" className="input" min={1} value={form.max_cpu_count}
          onChange={e => setForm((f: any) => ({ ...f, max_cpu_count: +e.target.value }))} />
      </div>
      <div>
        <label className="label">Max RAM (GB)</label>
        <input type="number" className="input" min={1} value={form.max_memory_gb}
          onChange={e => setForm((f: any) => ({ ...f, max_memory_gb: +e.target.value }))} />
      </div>
      <div>
        <label className="label">Max Disk (GB)</label>
        <input type="number" className="input" min={1} value={form.max_disk_gb}
          onChange={e => setForm((f: any) => ({ ...f, max_disk_gb: +e.target.value }))} />
      </div>
    </div>
  )
}

// ─── Endpoint Card ─────────────────────────────────────────────────────────────

function EndpointCard({ endpoint }: { endpoint: Endpoint }) {
  const qc = useQueryClient()
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<boolean | null>(null)
  const [syncing, setSyncing] = useState(false)

  const deleteMutation = useMutation({
    mutationFn: () => endpointsApi.delete(endpoint.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['endpoints'] }),
  })

  const updateMutation = useMutation({
    mutationFn: (data: any) => endpointsApi.update(endpoint.id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['endpoints'] })
      setEditing(false)
    },
  })

  const handleTest = async () => {
    setTesting(true)
    try {
      const res = await endpointsApi.test(endpoint.id)
      setTestResult(res.connected)
    } catch {
      setTestResult(false)
    } finally {
      setTesting(false)
    }
  }

  const handleSync = async () => {
    setSyncing(true)
    try {
      await endpointsApi.sync(endpoint.id)
    } finally {
      setSyncing(false)
    }
  }

  return (
    <div className="card overflow-hidden">
      <div className="px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-primary-50 flex items-center justify-center shrink-0">
            <Server size={16} className="text-primary-600" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold text-slate-800">{endpoint.name}</h3>
              <span className={clsx(
                'badge text-[10px]',
                endpoint.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'
              )}>
                {endpoint.is_active ? 'Active' : 'Inactive'}
              </span>
              {testResult !== null && (
                <span className={clsx('badge text-[10px]', testResult ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700')}>
                  {testResult ? <><CheckCircle size={9} className="inline mr-0.5" />Connected</> : <><XCircle size={9} className="inline mr-0.5" />Failed</>}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">{endpoint.url}</p>
            <div className="flex items-center gap-3 mt-1">
              <span className="text-[10px] text-slate-400">User: {endpoint.username}</span>
              {endpoint.project && <span className="text-[10px] text-slate-400">Project: {endpoint.project}</span>}
              <span className="text-[10px] text-slate-400">Sync: every {endpoint.sync_interval}m</span>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button onClick={handleTest} disabled={testing} className="btn-secondary text-xs py-1.5 px-2.5" title="Test connection">
              {testing ? <Loader2 size={12} className="animate-spin" /> : <Wifi size={12} />}
              {testing ? 'Testing' : 'Test'}
            </button>
            <button onClick={handleSync} disabled={syncing} className="btn-secondary text-xs py-1.5 px-2.5" title="Sync VMs">
              {syncing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
              {syncing ? 'Syncing' : 'Sync'}
            </button>
            <button onClick={() => setEditing(!editing)} className="btn-secondary text-xs py-1.5 px-2.5">
              <Edit2 size={12} />
            </button>
            <button
              onClick={() => { if (confirm('Delete endpoint?')) deleteMutation.mutate() }}
              className="btn-secondary text-xs py-1.5 px-2.5 hover:border-red-200 hover:text-red-600"
            >
              <Trash2 size={12} />
            </button>
            <button onClick={() => setExpanded(!expanded)} className="btn-secondary text-xs py-1.5 px-2">
              {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          </div>
        </div>

        {editing && (
          <div className="mt-4 pt-4 border-t border-slate-100">
            <EndpointForm
              initial={endpoint}
              onSave={(data) => updateMutation.mutate(data)}
              onCancel={() => setEditing(false)}
            />
          </div>
        )}
      </div>

      {expanded && (
        <div className="px-5 pb-4 border-t border-slate-100">
          <ThresholdSection endpoint={endpoint} />
        </div>
      )}
    </div>
  )
}

// ─── Endpoints Section ─────────────────────────────────────────────────────────

function EndpointsSection() {
  const qc = useQueryClient()
  const [showNewForm, setShowNewForm] = useState(false)

  const { data: endpoints = [], isLoading } = useQuery({
    queryKey: ['endpoints'],
    queryFn: endpointsApi.list,
  })

  const createMutation = useMutation({
    mutationFn: (data: any) => endpointsApi.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['endpoints'] })
      setShowNewForm(false)
    },
  })

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Server size={15} className="text-primary-500" />
          <h2 className="text-sm font-bold text-slate-700">Nutanix Endpoints</h2>
        </div>
        <button onClick={() => setShowNewForm(!showNewForm)} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-primary-600 bg-primary-50 hover:bg-primary-100 rounded-xl transition-colors">
          <Plus size={11} /> Add Endpoint
        </button>
      </div>

      <div className="flex items-start gap-3 p-4 bg-blue-50 border border-blue-200 rounded-xl">
        <Settings size={16} className="text-blue-600 shrink-0 mt-0.5" />
        <div>
          <p className="text-sm font-medium text-blue-800">Nutanix Prism Central Integration</p>
          <p className="text-xs text-blue-700 mt-0.5">
            Configure one or more Prism Central endpoints. VM inventory will be collected periodically.
            Set per-project thresholds to control maximum resource allocations for AI-driven changes.
          </p>
        </div>
      </div>

      {showNewForm && (
        <div className="card p-5">
          <h3 className="font-semibold text-slate-800 mb-4 flex items-center gap-2">
            <Plus size={16} className="text-primary-600" />
            New Endpoint
          </h3>
          <EndpointForm
            onSave={(data) => createMutation.mutate(data)}
            onCancel={() => setShowNewForm(false)}
          />
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-10">
          <Loader2 size={18} className="animate-spin text-slate-400" />
        </div>
      ) : endpoints.length === 0 && !showNewForm ? (
        <div className="card p-10 text-center">
          <Server size={32} className="mx-auto text-slate-300 mb-3" />
          <p className="font-medium text-slate-600 mb-1">No Endpoints Configured</p>
          <p className="text-sm text-slate-500 mb-4">
            Add a Nutanix Prism Central endpoint to start managing VMs
          </p>
          <button onClick={() => setShowNewForm(true)} className="btn-primary">
            <Plus size={14} />
            Add First Endpoint
          </button>
        </div>
      ) : (
        endpoints.map(ep => <EndpointCard key={ep.id} endpoint={ep} />)
      )}
    </div>
  )
}

// ─── Configuration Page ────────────────────────────────────────────────────────

const ALL_TABS = [
  { id: 'endpoints', label: 'Endpoints', icon: Server, adminOnly: false },
  { id: 'webhooks',  label: 'Webhooks',  icon: Bell,   adminOnly: true },
  { id: 'security',  label: 'Security',  icon: Lock,   adminOnly: true },
  { id: 'users',     label: 'Users & AD', icon: Shield, adminOnly: true },
] as const

type TabId = typeof ALL_TABS[number]['id']

export default function ConfigurationPage() {
  const isAdmin = useIsAdmin()
  const [activeTab, setActiveTab] = useState<TabId>('endpoints')
  const TABS = ALL_TABS.filter(t => !t.adminOnly || isAdmin)

  return (
    <div className="flex-1 overflow-y-auto bg-surface-50">
      {/* Header */}
      <div className="bg-white border-b border-slate-200 px-8 py-6">
        <div className="max-w-4xl mx-auto">
          <h1 className="text-2xl font-bold text-slate-900">Configuration</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Manage endpoints, webhook notifications, and security settings
          </p>
        </div>
      </div>

      {/* Tab bar */}
      <div className="bg-white border-b border-slate-200 px-8">
        <div className="max-w-4xl mx-auto flex gap-1">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={clsx(
                'flex items-center gap-2 px-4 py-3 text-sm font-semibold border-b-2 -mb-px transition-colors',
                activeTab === id
                  ? 'border-primary-500 text-primary-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              )}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-8 py-6">
        {activeTab === 'endpoints' && <EndpointsSection />}
        {activeTab === 'webhooks'  && <WebhooksSection />}
        {activeTab === 'security'  && <SecuritySection />}
        {activeTab === 'users'     && <UsersSection />}
      </div>
    </div>
  )
}

// ─── Webhook Settings ───────────────────────────────────────────────────────

const WEBHOOK_EVENTS = [
  { value: 'change_approved', label: 'Change Approved' },
  { value: 'change_applied',  label: 'Change Applied' },
  { value: 'change_failed',   label: 'Change Failed' },
  { value: 'insight_critical', label: 'Critical Insight' },
]

function WebhooksSection() {
  const qc = useQueryClient()
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState<{ name: string; url: string; webhook_type: 'generic' | 'slack' | 'teams'; events: string[]; enabled: boolean }>({ name: '', url: '', webhook_type: 'generic', events: [], enabled: true })

  const { data: webhooks = [], isLoading } = useQuery({ queryKey: ['webhooks'], queryFn: webhooksApi.list })

  const createMut = useMutation({
    mutationFn: webhooksApi.create,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['webhooks'] }); setShowForm(false); setForm({ name: '', url: '', webhook_type: 'generic', events: [], enabled: true }) },
  })
  const deleteMut = useMutation({
    mutationFn: webhooksApi.delete,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['webhooks'] }),
  })
  const testMut = useMutation({ mutationFn: webhooksApi.test })

  const toggleEvent = (ev: string) =>
    setForm(f => ({ ...f, events: f.events.includes(ev) ? f.events.filter(e => e !== ev) : [...f.events, ev] }))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Bell size={15} className="text-primary-500" />
          <h2 className="text-sm font-bold text-slate-700">Webhook Notifications</h2>
        </div>
        <button onClick={() => setShowForm(s => !s)}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-primary-600 bg-primary-50 hover:bg-primary-100 rounded-xl transition-colors">
          <Plus size={11} /> Add Webhook
        </button>
      </div>

      {showForm && (
        <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-3 animate-fade-in">
          <input className="w-full rounded-xl border border-slate-200 text-sm px-3 py-2"
            placeholder="Name (e.g. Slack #ops)" value={form.name}
            onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
          <input className="w-full rounded-xl border border-slate-200 text-sm px-3 py-2"
            placeholder="Webhook URL (https://...)" value={form.url}
            onChange={e => setForm(f => ({ ...f, url: e.target.value }))} />
          <div className="flex gap-2">
            {(['generic', 'slack', 'teams'] as const).map(t => (
              <button key={t} onClick={() => setForm(f => ({ ...f, webhook_type: t }))}
                className={clsx('flex-1 py-1.5 text-xs font-semibold rounded-xl border transition-all capitalize',
                  form.webhook_type === t ? 'bg-primary-500 text-white border-primary-500' : 'bg-white text-slate-600 border-slate-200 hover:border-primary-300')}>
                {t}
              </button>
            ))}
          </div>
          <div>
            <p className="text-xs font-semibold text-slate-600 mb-1.5">Trigger on events:</p>
            <div className="flex flex-wrap gap-1.5">
              {WEBHOOK_EVENTS.map(ev => (
                <button key={ev.value} onClick={() => toggleEvent(ev.value)}
                  className={clsx('px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition-all',
                    form.events.includes(ev.value) ? 'bg-primary-500 text-white border-primary-500' : 'bg-white text-slate-600 border-slate-200 hover:border-primary-300')}>
                  {ev.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setShowForm(false)} className="flex-1 py-2 text-xs font-semibold text-slate-600 bg-slate-200 rounded-xl hover:bg-slate-300 transition-colors">Cancel</button>
            <button onClick={() => createMut.mutate(form)} disabled={!form.name || !form.url || form.events.length === 0 || createMut.isPending}
              className="flex-1 py-2 text-xs font-bold text-white rounded-xl disabled:opacity-50"
              style={{ background: 'linear-gradient(135deg,#2563eb,#1d4ed8)' }}>
              {createMut.isPending ? <Loader2 size={12} className="animate-spin mx-auto" /> : 'Save Webhook'}
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-4"><Loader2 size={14} className="animate-spin text-slate-300" /></div>
      ) : webhooks.length === 0 && !showForm ? (
        <p className="text-xs text-slate-400 text-center py-4">No webhooks configured. Add one to receive notifications in Slack, Teams, or any HTTP endpoint.</p>
      ) : (
        webhooks.map(wh => (
          <div key={wh.id} className="flex items-center gap-3 bg-white rounded-2xl border border-slate-200 p-3">
            <Bell size={13} className="text-slate-400 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-slate-700 truncate">{wh.name}</p>
              <p className="text-[10px] text-slate-400 truncate">{wh.url}</p>
              <div className="flex flex-wrap gap-1 mt-0.5">
                {wh.events.map(ev => <span key={ev} className="badge bg-blue-100 text-blue-700 text-[9px]">{ev.replace('_', ' ')}</span>)}
              </div>
            </div>
            <button onClick={() => testMut.mutate(wh.id)} disabled={testMut.isPending}
              title="Send test" className="text-[10px] text-slate-400 hover:text-primary-500 font-semibold transition-colors px-2 py-1">
              Test
            </button>
            <button onClick={() => deleteMut.mutate(wh.id)}
              className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 transition-all">
              <Trash2 size={11} />
            </button>
          </div>
        ))
      )}
    </div>
  )
}

// ─── Security & Settings Section ────────────────────────────────────────────

function SecuritySection() {
  const qc = useQueryClient()
  const [newPin, setNewPin] = useState('')
  const [saved, setSaved] = useState(false)

  const { data: settings } = useQuery<AppSettings>({ queryKey: ['app-settings'], queryFn: appSettingsApi.get })

  const updateMut = useMutation({
    mutationFn: appSettingsApi.update,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['app-settings'] }); setSaved(true); setNewPin(''); setTimeout(() => setSaved(false), 2000) },
  })

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Lock size={15} className="text-primary-500" />
        <h2 className="text-sm font-bold text-slate-700">Security & Access</h2>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
        {/* Approval PIN */}
        <div>
          <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mb-2">
            <Shield size={11} className="text-amber-500" />
            Approval PIN
          </label>
          <p className="text-[11px] text-slate-500 mb-3">
            Require a PIN before applying or rolling back VM changes.
            Status: <span className={clsx('font-semibold', settings?.has_pin ? 'text-emerald-600' : 'text-slate-400')}>
              {settings?.has_pin ? '● PIN set' : '○ No PIN'}
            </span>
          </p>
          <div className="flex gap-2 flex-wrap">
            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input type="checkbox" className="rounded"
                checked={settings?.require_pin_for_apply ?? false}
                onChange={e => updateMut.mutate({ require_pin_for_apply: e.target.checked })}
              />
              Require PIN for approvals
            </label>
          </div>
          <div className="flex gap-2 mt-3">
            <input type="password" placeholder={settings?.has_pin ? 'Change PIN…' : 'Set new PIN…'}
              value={newPin} onChange={e => setNewPin(e.target.value)}
              className="flex-1 rounded-xl border border-slate-200 text-sm px-3 py-2" />
            <button onClick={() => updateMut.mutate({ approval_pin: newPin })}
              disabled={!newPin || updateMut.isPending}
              className="px-3 py-2 text-xs font-bold text-white rounded-xl disabled:opacity-50"
              style={{ background: 'linear-gradient(135deg,#2563eb,#1d4ed8)' }}>
              {saved ? '✓' : updateMut.isPending ? <Loader2 size={11} className="animate-spin" /> : 'Save'}
            </button>
            {settings?.has_pin && (
              <button onClick={() => updateMut.mutate({ clear_pin: true })}
                className="px-3 py-2 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-xl transition-colors">
                Clear PIN
              </button>
            )}
          </div>
        </div>

        {/* Export */}
        <div className="border-t border-slate-100 pt-4">
          <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mb-2">
            <Download size={11} className="text-slate-500" />
            Audit Export
          </label>
          <p className="text-[11px] text-slate-500 mb-3">Download complete change history and activity logs as CSV.</p>
          <div className="flex gap-2">
            <a href={exportApi.changesUrl()} download
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors">
              <Download size={11} /> Changes CSV
            </a>
            <a href={exportApi.logsUrl()} download
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors">
              <Download size={11} /> Activity Logs CSV
            </a>
          </div>
        </div>
      </div>
    </div>
  )
}


// ─── Users & AD Section ──────────────────────────────────────────────────────

const ROLE_OPTIONS = ['admin', 'operator', 'viewer'] as const
const ROLE_COLORS: Record<string, string> = {
  admin: 'bg-blue-100 text-blue-700',
  operator: 'bg-emerald-100 text-emerald-700',
  viewer: 'bg-slate-100 text-slate-600',
}

function UsersSection() {
  const { user: currentUser } = useAuth()
  const qc = useQueryClient()
  const [showAddUser, setShowAddUser] = useState(false)
  const [editingUser, setEditingUser] = useState<AuthUser | null>(null)
  const [showADForm, setShowADForm] = useState(false)
  const [adTestResult, setADTestResult] = useState<{ connected: boolean; message: string } | null>(null)
  const [adTestLoading, setADTestLoading] = useState(false)

  const { data: users = [], isLoading: usersLoading } = useQuery({
    queryKey: ['users'],
    queryFn: usersApi.list,
  })

  const { data: adConfig } = useQuery({
    queryKey: ['ad-config'],
    queryFn: authApi.getADConfig,
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => usersApi.delete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof usersApi.update>[1] }) =>
      usersApi.update(id, data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['users'] }); setEditingUser(null) },
  })

  const testAD = async () => {
    setADTestLoading(true)
    setADTestResult(null)
    try {
      const result = await authApi.testADConfig()
      setADTestResult(result)
    } catch (err: unknown) {
      setADTestResult({ connected: false, message: (err as Error).message })
    } finally {
      setADTestLoading(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* User List */}
      <div className="card">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-bold text-slate-700">User Accounts</h2>
            <p className="text-xs text-slate-500 mt-0.5">Manage local users and LDAP accounts</p>
          </div>
          <button onClick={() => setShowAddUser(true)} className="btn-primary text-xs px-3 py-1.5 flex items-center gap-1.5">
            <Plus size={13} /> Add User
          </button>
        </div>

        {showAddUser && (
          <div className="px-5 py-4 border-b border-slate-100 bg-slate-50">
            <AddUserForm onSave={() => { qc.invalidateQueries({ queryKey: ['users'] }); setShowAddUser(false) }} onCancel={() => setShowAddUser(false)} />
          </div>
        )}

        {usersLoading ? (
          <div className="flex justify-center py-8"><Loader2 size={18} className="animate-spin text-slate-400" /></div>
        ) : (
          <div className="divide-y divide-slate-100">
            {users.map(u => (
              <div key={u.id} className="flex items-center gap-3 px-5 py-3">
                <div className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold text-white bg-primary-600 shrink-0">
                  {u.username[0].toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-slate-800">{u.username}</span>
                    {u.id === currentUser?.id && <span className="text-[10px] text-slate-400">(you)</span>}
                    {!u.is_active && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-red-100 text-red-600">disabled</span>}
                  </div>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className={clsx('text-[10px] font-semibold px-1.5 py-0.5 rounded-full', ROLE_COLORS[u.role])}>{u.role}</span>
                    <span className="text-[10px] text-slate-400">{u.auth_type === 'ldap' ? 'Active Directory' : 'Local'}</span>
                    {u.email && <span className="text-[10px] text-slate-400 truncate">{u.email}</span>}
                  </div>
                </div>
                {editingUser?.id === u.id ? (
                  <div className="flex items-center gap-2">
                    <select
                      value={editingUser.role}
                      onChange={e => setEditingUser({ ...editingUser, role: e.target.value as AuthUser['role'] })}
                      className="input text-xs py-1 px-2"
                    >
                      {ROLE_OPTIONS.map(r => <option key={r} value={r}>{r}</option>)}
                    </select>
                    <button onClick={() => updateMutation.mutate({ id: u.id, data: { role: editingUser.role } })}
                      className="btn-primary text-xs px-2 py-1">Save</button>
                    <button onClick={() => setEditingUser(null)} className="btn-secondary text-xs px-2 py-1">Cancel</button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1">
                    <button onClick={() => setEditingUser(u)} className="btn-ghost text-xs px-2 py-1 flex items-center gap-1">
                      <Edit2 size={11} /> Edit
                    </button>
                    {u.id !== currentUser?.id && (
                      <button onClick={() => { if (window.confirm(`Delete user "${u.username}"?`)) deleteMutation.mutate(u.id) }}
                        className="btn-ghost text-xs px-2 py-1 text-red-500 hover:text-red-700 flex items-center gap-1">
                        <Trash2 size={11} /> Delete
                      </button>
                    )}
                    <button onClick={() => updateMutation.mutate({ id: u.id, data: { is_active: !u.is_active } })}
                      className="btn-ghost text-xs px-2 py-1 flex items-center gap-1">
                      {u.is_active ? <XCircle size={11} /> : <CheckCircle size={11} />}
                      {u.is_active ? 'Disable' : 'Enable'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Active Directory Configuration */}
      <div className="card">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-bold text-slate-700">Active Directory / LDAP</h2>
            <p className="text-xs text-slate-500 mt-0.5">Allow AD users to sign in with domain credentials</p>
          </div>
          <div className="flex items-center gap-2">
            {adConfig?.enabled && (
              <span className="text-xs px-2 py-1 rounded-full bg-emerald-100 text-emerald-700 font-medium">Enabled</span>
            )}
            <button onClick={() => setShowADForm(v => !v)} className="btn-secondary text-xs px-3 py-1.5 flex items-center gap-1.5">
              <Settings size={13} /> Configure
            </button>
          </div>
        </div>

        {showADForm && <ADConfigForm adConfig={adConfig} onSaved={() => { qc.invalidateQueries({ queryKey: ['ad-config'] }); setShowADForm(false) }} />}

        <div className="px-5 py-4">
          <button onClick={testAD} disabled={adTestLoading || !adConfig?.enabled}
            className="btn-secondary text-xs px-3 py-1.5 flex items-center gap-1.5">
            {adTestLoading ? <Loader2 size={13} className="animate-spin" /> : <Wifi size={13} />}
            Test Connection
          </button>
          {adTestResult && (
            <div className={clsx('mt-3 flex items-center gap-2 text-xs p-2.5 rounded-xl',
              adTestResult.connected ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600')}>
              {adTestResult.connected ? <CheckCircle size={13} /> : <XCircle size={13} />}
              {adTestResult.message}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function AddUserForm({ onSave, onCancel }: { onSave: () => void; onCancel: () => void }) {
  const qc = useQueryClient()
  const [form, setForm] = useState({ username: '', email: '', full_name: '', password: '', role: 'viewer' as string, must_change_password: true })
  const [error, setError] = useState<string | null>(null)
  const set = (k: string, v: string | boolean) => setForm(f => ({ ...f, [k]: v }))

  const createMutation = useMutation({
    mutationFn: () => usersApi.create({ ...form, must_change_password: form.must_change_password }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['users'] }); onSave() },
    onError: (err: Error) => setError(err.message),
  })

  return (
    <div className="space-y-3">
      <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">New User</h3>
      {error && <div className="text-xs text-red-600 bg-red-50 px-3 py-2 rounded-xl">{error}</div>}
      <div className="grid grid-cols-2 gap-3">
        <div><label className="label">Username *</label><input className="input" value={form.username} onChange={e => set('username', e.target.value)} /></div>
        <div><label className="label">Role *</label>
          <select className="input" value={form.role} onChange={e => set('role', e.target.value)}>
            {ROLE_OPTIONS.map(r => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <div><label className="label">Email</label><input className="input" type="email" value={form.email} onChange={e => set('email', e.target.value)} /></div>
        <div><label className="label">Full Name</label><input className="input" value={form.full_name} onChange={e => set('full_name', e.target.value)} /></div>
        <div className="col-span-2"><label className="label">Password</label><input className="input" type="password" value={form.password} onChange={e => set('password', e.target.value)} /></div>
        <div className="col-span-2 flex items-center gap-2">
          <input type="checkbox" id="must_change" checked={form.must_change_password} onChange={e => set('must_change_password', e.target.checked)} className="rounded" />
          <label htmlFor="must_change" className="text-xs text-slate-600">Require password change on first login</label>
        </div>
      </div>
      <div className="flex gap-2">
        <button onClick={() => createMutation.mutate()} disabled={!form.username || !form.password || createMutation.isPending}
          className="btn-primary text-xs px-3 py-1.5 flex items-center gap-1.5">
          {createMutation.isPending ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />} Create User
        </button>
        <button onClick={onCancel} className="btn-secondary text-xs px-3 py-1.5">Cancel</button>
      </div>
    </div>
  )
}

function ADConfigForm({ adConfig, onSaved }: { adConfig?: ADConfig; onSaved: () => void }) {
  const [form, setForm] = useState({
    server_url: adConfig?.server_url ?? '',
    bind_dn: adConfig?.bind_dn ?? '',
    bind_password: '',
    base_dn: adConfig?.base_dn ?? '',
    user_search_filter: adConfig?.user_search_filter ?? '(sAMAccountName={username})',
    admin_group_dn: adConfig?.admin_group_dn ?? '',
    operator_group_dn: adConfig?.operator_group_dn ?? '',
    viewer_group_dn: adConfig?.viewer_group_dn ?? '',
    default_role: adConfig?.default_role ?? 'viewer',
    enabled: adConfig?.enabled ?? false,
  })
  const [error, setError] = useState<string | null>(null)
  const set = (k: string, v: string | boolean) => setForm(f => ({ ...f, [k]: v }))

  const saveMutation = useMutation({
    mutationFn: () => authApi.updateADConfig(form),
    onSuccess: onSaved,
    onError: (err: Error) => setError(err.message),
  })

  return (
    <div className="px-5 pb-4 border-b border-slate-100 space-y-3">
      {error && <div className="text-xs text-red-600 bg-red-50 px-3 py-2 rounded-xl">{error}</div>}
      <div className="grid grid-cols-2 gap-3 mt-3">
        <div className="col-span-2">
          <label className="label">Server URL</label>
          <input className="input" value={form.server_url} onChange={e => set('server_url', e.target.value)} placeholder="ldap://dc.corp.com or ldaps://dc.corp.com:636" />
        </div>
        <div><label className="label">Base DN</label><input className="input" value={form.base_dn} onChange={e => set('base_dn', e.target.value)} placeholder="DC=corp,DC=com" /></div>
        <div><label className="label">Default Role</label>
          <select className="input" value={form.default_role} onChange={e => set('default_role', e.target.value)}>
            {ROLE_OPTIONS.map(r => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <div><label className="label">Service Account DN (optional)</label><input className="input" value={form.bind_dn} onChange={e => set('bind_dn', e.target.value)} placeholder="CN=svc-vmgmt,OU=ServiceAccounts,DC=corp,DC=com" /></div>
        <div><label className="label">Service Account Password</label><input className="input" type="password" value={form.bind_password} onChange={e => set('bind_password', e.target.value)} placeholder="Leave blank to keep existing" /></div>
        <div className="col-span-2"><label className="label">User Search Filter</label><input className="input" value={form.user_search_filter} onChange={e => set('user_search_filter', e.target.value)} /></div>
        <div><label className="label">Admin Group DN (optional)</label><input className="input" value={form.admin_group_dn} onChange={e => set('admin_group_dn', e.target.value)} placeholder="CN=VMAdmins,OU=Groups,DC=corp,DC=com" /></div>
        <div><label className="label">Operator Group DN (optional)</label><input className="input" value={form.operator_group_dn} onChange={e => set('operator_group_dn', e.target.value)} /></div>
        <div><label className="label">Viewer Group DN (optional)</label><input className="input" value={form.viewer_group_dn} onChange={e => set('viewer_group_dn', e.target.value)} /></div>
        <div className="col-span-2 flex items-center gap-2">
          <input type="checkbox" id="ad_enabled" checked={form.enabled} onChange={e => set('enabled', e.target.checked)} className="rounded" />
          <label htmlFor="ad_enabled" className="text-xs text-slate-600 font-medium">Enable Active Directory authentication</label>
        </div>
      </div>
      <div className="flex gap-2">
        <button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}
          className="btn-primary text-xs px-3 py-1.5 flex items-center gap-1.5">
          {saveMutation.isPending ? <Loader2 size={12} className="animate-spin" /> : null} Save AD Config
        </button>
        <button onClick={onSaved} className="btn-secondary text-xs px-3 py-1.5">Cancel</button>
      </div>
    </div>
  )
}
