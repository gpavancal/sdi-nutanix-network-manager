import { useState, useEffect, useRef } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Lightbulb, AlertTriangle, Info, Zap, RefreshCw, CheckCircle,
  Loader2, Server, FolderOpen, Cpu, MemoryStick, HardDrive,
  Monitor, Power, PowerOff, ChevronDown, MessageSquare, Send,
} from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import { clsx } from 'clsx'
import { relativeTime } from '../utils/time'
import { insightsApi, infrastructureApi, endpointsApi } from '../api/client'
import type { Insight, ClusterSummary, ProjectSummary, Endpoint } from '../types'

// ─── Shared helpers ───────────────────────────────────────────────────────────

function fmtVal(val: number, unit: string): string {
  if (unit === '%') return `${val.toFixed(2)}%`
  if (unit === ' GiB') {
    if (val >= 1024) return `${(val / 1024).toFixed(2)} TiB`
    return `${val.toFixed(1)} GiB`
  }
  if (unit === ' GB' && val >= 1000) return `${(val / 1000).toFixed(1)} TB`
  return `${val}${unit}`
}

function ResourceBar({ used, total, label, unit = '', sublabel }: {
  used: number; total: number; label: string; unit?: string; sublabel?: string
}) {
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : used
  const pctDisplay = unit === '%' ? used : pct
  const color = pctDisplay >= 90 ? 'bg-red-500' : pctDisplay >= 70 ? 'bg-amber-400' : 'bg-emerald-500'
  const barWidth = unit === '%' ? used : Math.min(100, pct)
  return (
    <div>
      <div className="flex justify-between text-[10px] text-slate-500 mb-1">
        <span>{label}</span>
        <span className="font-mono font-semibold text-slate-700">
          {unit === '%'
            ? <>{fmtVal(used, '%')}</>
            : <>{fmtVal(used, unit)} / {fmtVal(total, unit)} <span className="text-slate-400">({pct.toFixed(1)}%)</span></>
          }
        </span>
      </div>
      <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
        <div className={clsx('h-full rounded-full transition-all', color)} style={{ width: `${barWidth}%` }} />
      </div>
      {sublabel && <div className="text-[10px] text-slate-400 mt-0.5">{sublabel}</div>}
    </div>
  )
}

function QuotaBar({ used, quota, label, unit = '' }: {
  used: number; quota: number | null; label: string; unit?: string
}) {
  if (!quota) {
    return (
      <div className="flex justify-between text-[10px]">
        <span className="text-slate-400">{label}</span>
        <span className="font-mono font-semibold text-slate-700">{used}{unit} <span className="text-slate-400 font-normal">(no quota)</span></span>
      </div>
    )
  }
  return <ResourceBar used={used} total={quota} label={label} unit={unit} />
}

function EndpointPicker({ endpoints, value, onChange }: {
  endpoints: Endpoint[]; value: string; onChange: (id: string) => void
}) {
  if (endpoints.length <= 1) return null
  return (
    <div className="relative inline-block">
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="appearance-none pl-3 pr-8 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-xl text-slate-700 cursor-pointer hover:border-primary-300 focus:outline-none focus:ring-2 focus:ring-primary-200"
      >
        {endpoints.map(ep => (
          <option key={ep.id} value={ep.id}>{ep.name}</option>
        ))}
      </select>
      <ChevronDown size={12} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
    </div>
  )
}

// ─── Insights tab ─────────────────────────────────────────────────────────────

const severityConfig = {
  critical: { icon: AlertTriangle, bg: 'bg-red-50', border: 'border-red-200', text: 'text-red-700', badge: 'bg-red-100 text-red-700', label: 'Critical' },
  warning:  { icon: AlertTriangle, bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-700', badge: 'bg-amber-100 text-amber-700', label: 'Warning' },
  info:     { icon: Info,          bg: 'bg-blue-50',  border: 'border-blue-200',  text: 'text-blue-600',  badge: 'bg-blue-100 text-blue-700',  label: 'Info' },
}

function InsightCard({ insight }: { insight: Insight }) {
  const qc = useQueryClient()
  const cfg = severityConfig[insight.severity] || severityConfig.info
  const Icon = cfg.icon
  const [expanded, setExpanded] = useState(false)

  const dismiss = useMutation({
    mutationFn: () => insightsApi.dismiss(insight.id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['insights'] })
      qc.invalidateQueries({ queryKey: ['insights-count'] })
    },
  })

  return (
    <div className={clsx('rounded-2xl border p-4 transition-shadow hover:shadow-card-md', cfg.bg, cfg.border)}>
      <div className="flex items-start gap-3">
        <div className={clsx('w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5', cfg.badge)}>
          <Icon size={14} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={clsx('text-xs font-bold', cfg.text)}>{insight.title}</span>
            <span className={clsx('badge text-[10px]', cfg.badge)}>{cfg.label}</span>
            {insight.vm_name && (
              <span className="badge bg-slate-100 text-slate-600 text-[10px]">{insight.vm_name}</span>
            )}
          </div>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">{insight.message}</p>
          {insight.recommendation && (
            <button
              onClick={() => setExpanded(e => !e)}
              className="text-[10px] text-primary-500 hover:text-primary-600 font-medium mt-1 transition-colors"
            >
              {expanded ? 'Hide recommendation ▲' : 'Show recommendation ▼'}
            </button>
          )}
          {expanded && insight.recommendation && (
            <div className="mt-2 p-2.5 rounded-xl bg-white/70 border border-white/80">
              <p className="text-[11px] text-slate-600 leading-relaxed">💡 {insight.recommendation}</p>
            </div>
          )}
          <div className="flex items-center justify-between mt-2">
            <span className="text-[10px] text-slate-400">{relativeTime(insight.created_at)}</span>
            <button
              onClick={() => dismiss.mutate()}
              disabled={dismiss.isPending}
              className="flex items-center gap-1 text-[10px] text-slate-500 hover:text-emerald-600 font-medium transition-colors disabled:opacity-50"
            >
              {dismiss.isPending ? <Loader2 size={10} className="animate-spin" /> : <CheckCircle size={10} />}
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function InsightsTab() {
  const qc = useQueryClient()
  const [severityFilter, setSeverityFilter] = useState<string>('')
  const [showDismissed, setShowDismissed] = useState(false)
  const autoScanned = useRef(false)

  const { data: insights = [], isLoading, isFetching } = useQuery({
    queryKey: ['insights', severityFilter, showDismissed],
    queryFn: () => insightsApi.list({ severity: severityFilter || undefined, dismissed: showDismissed }),
    staleTime: 60_000,
    refetchInterval: 60_000,
  })

  useEffect(() => {
    if (!isLoading && insights.length === 0 && !autoScanned.current) {
      autoScanned.current = true
      let interval: ReturnType<typeof setInterval> | null = null
      insightsApi.scan().then(() => {
        let attempts = 0
        interval = setInterval(() => {
          qc.invalidateQueries({ queryKey: ['insights'] })
          qc.invalidateQueries({ queryKey: ['insights-count'] })
          attempts++
          if (attempts >= 10 && interval) { clearInterval(interval); interval = null }
        }, 1000)
      }).catch(() => {})
      return () => { if (interval) clearInterval(interval) }
    }
  }, [isLoading, insights.length, qc])

  const scanMutation = useMutation({
    mutationFn: () => insightsApi.scan(),
    onSuccess: () => {
      let attempts = 0
      const interval = setInterval(() => {
        qc.invalidateQueries({ queryKey: ['insights'] })
        qc.invalidateQueries({ queryKey: ['insights-count'] })
        attempts++
        if (attempts >= 10) clearInterval(interval)
      }, 1000)
    },
  })

  const bySeverity = { critical: 0, warning: 0, info: 0 }
  insights.forEach(i => { if (i.severity in bySeverity) bySeverity[i.severity as keyof typeof bySeverity]++ })

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">Automated recommendations based on your VM inventory</p>
        <button
          onClick={() => scanMutation.mutate()}
          disabled={scanMutation.isPending}
          className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-primary-600 bg-primary-50 hover:bg-primary-100 rounded-xl transition-colors disabled:opacity-50"
        >
          {scanMutation.isPending ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} className={isFetching && !scanMutation.isPending ? 'animate-spin opacity-50' : ''} />}
          {scanMutation.isPending ? 'Scanning…' : 'Scan Now'}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {([['critical', 'Critical', '#ef4444'], ['warning', 'Warnings', '#f59e0b'], ['info', 'Informational', '#3b82f6']] as const).map(([sev, label, color]) => (
          <button
            key={sev}
            onClick={() => setSeverityFilter(s => s === sev ? '' : sev)}
            className={clsx(
              'rounded-2xl p-4 text-left border-2 transition-all',
              severityFilter === sev ? 'border-current shadow-card-md' : 'border-transparent bg-white dark:bg-slate-800 shadow-card hover:shadow-card-md'
            )}
            style={severityFilter === sev ? { borderColor: color, background: `${color}10` } : {}}
          >
            <div className="text-2xl font-bold" style={{ color }}>{bySeverity[sev]}</div>
            <div className="text-xs text-slate-500 mt-0.5">{label}</div>
          </button>
        ))}
      </div>

      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
          <input type="checkbox" checked={showDismissed} onChange={e => setShowDismissed(e.target.checked)} className="rounded" />
          Show dismissed
        </label>
      </div>

      {isLoading && insights.length === 0 ? (
        <div className="flex justify-center py-12"><Loader2 size={20} className="animate-spin text-slate-300" /></div>
      ) : insights.length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-slate-800 rounded-3xl border border-slate-200 dark:border-slate-700">
          {isFetching ? (
            <>
              <div className="w-14 h-14 bg-blue-50 rounded-2xl flex items-center justify-center mx-auto mb-3">
                <Loader2 size={22} className="text-blue-400 animate-spin" />
              </div>
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Scanning inventory…</p>
              <p className="text-xs text-slate-400 mt-1">Checking all VMs for potential improvements.</p>
            </>
          ) : (
            <>
              <div className="w-14 h-14 bg-emerald-100 rounded-2xl flex items-center justify-center mx-auto mb-3">
                <Zap size={22} className="text-emerald-600" />
              </div>
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">All clear!</p>
              <p className="text-xs text-slate-400 mt-1">No insights found. Your inventory looks healthy.</p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {insights.map(i => <InsightCard key={i.id} insight={i} />)}
        </div>
      )}
    </div>
  )
}

// ─── Cluster tab ─────────────────────────────────────────────────────────────

const FUNCTION_LABELS: Record<string, string> = {
  AOS: 'AOS', PRISM_CENTRAL: 'Prism Central', ONE_NODE_CLUSTER: 'Single Node',
  TWO_NODE_CLUSTER: 'Two Node', MULTICLUSTER: 'Multi-Cluster',
}

function ClusterCard({ cluster }: { cluster: ClusterSummary }) {
  const isPrismCentral = cluster.functions.includes('PRISM_CENTRAL')
  const features = cluster.functions
    .filter(f => f !== 'AOS')
    .map(f => FUNCTION_LABELS[f] ?? f)

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-card p-4 space-y-3">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-xl bg-blue-100 flex items-center justify-center shrink-0">
              <Server size={13} className="text-blue-600" />
            </div>
            <span className="text-sm font-bold text-slate-800">{cluster.name}</span>
            {isPrismCentral && (
              <span className="badge text-[9px] bg-violet-100 text-violet-700">Prism Central</span>
            )}
          </div>
          {cluster.external_ip && (
            <p className="text-[10px] text-slate-400 mt-0.5 ml-9">{cluster.external_ip}</p>
          )}
        </div>
        <div className="text-right shrink-0">
          <div className="text-[10px] text-slate-400">
            {cluster.node_count > 0 && <span>{cluster.node_count} node{cluster.node_count !== 1 ? 's' : ''}</span>}
          </div>
          {cluster.aos_version && (
            <div className="text-[10px] font-mono text-slate-500">AOS {cluster.aos_version}</div>
          )}
          {cluster.ncc_version && (
            <div className="text-[10px] font-mono text-slate-400">NCC {cluster.ncc_version}</div>
          )}
        </div>
      </div>

      {/* Resource bars */}
      <div className="space-y-2 pt-1">
        {/* CPU — simple percentage bar */}
        <ResourceBar
          used={cluster.cpu_usage_ppm > 0 ? cluster.cpu_usage_ppm / 10000 : 0}
          total={100}
          label="CPU Usage"
          unit="%"
        />
        {/* Memory — percentage including HA */}
        <ResourceBar
          used={cluster.memory_usage_ppm > 0
            ? cluster.memory_usage_ppm / 10000
            : cluster.memory_capacity_gib > 0
              ? (cluster.memory_used_gib / cluster.memory_capacity_gib) * 100
              : 0}
          total={100}
          label="Total Memory Usage (including HA)"
          unit="%"
        />
        {/* Storage — absolute TiB */}
        {cluster.storage_capacity_gib > 0 ? (
          <ResourceBar
            used={cluster.storage_used_gib}
            total={cluster.storage_capacity_gib}
            label="Storage Usage / Capacity"
            unit=" GiB"
          />
        ) : cluster.total_disk_gb > 0 ? (
          <div className="flex justify-between text-[10px] text-slate-500">
            <span>Storage Provisioned (VMs)</span>
            <span className="font-mono font-semibold text-slate-700">{cluster.total_disk_gb.toLocaleString()} GB</span>
          </div>
        ) : null}
      </div>

      {/* IOPS + IO Latency */}
      {(cluster.iops > 0 || cluster.io_latency_ms > 0) && (
        <div className="flex items-center gap-3 pt-1">
          {cluster.iops > 0 && (
            <span className="text-[10px] font-semibold text-slate-600">
              IOPS: <span className="text-slate-800">{cluster.iops.toLocaleString()}</span>
            </span>
          )}
          {cluster.io_latency_ms > 0 && (
            <span className="text-[10px] font-semibold text-slate-600">
              Latency: <span className="text-slate-800">{cluster.io_latency_ms} ms</span>
            </span>
          )}
        </div>
      )}

      {/* VM stats */}
      <div className="flex items-center gap-3 pt-1">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-600">
          <Power size={11} /> {cluster.vm_on} ON
        </div>
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
          <PowerOff size={11} /> {cluster.vm_off} OFF
        </div>
        <div className="text-[11px] text-slate-600 font-semibold ml-auto">
          {cluster.vm_total} VMs
        </div>
      </div>

      {/* Hypervisor & features */}
      {(cluster.hypervisor_types.length > 0 || features.length > 0) && (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {cluster.hypervisor_types.map(ht => (
            <span key={ht} className="badge text-[9px] bg-emerald-50 text-emerald-700">{ht}</span>
          ))}
          {features.map(f => (
            <span key={f} className="badge text-[9px] bg-slate-100 text-slate-600">{f}</span>
          ))}
          {cluster.cpu_models.map(m => (
            <span key={m} className="badge text-[9px] bg-blue-50 text-blue-600" title={m}>
              <Cpu size={8} className="inline mr-0.5" />{m.split(' ').slice(0, 3).join(' ')}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function ClustersTab({ endpointId }: { endpointId: string }) {
  const { data: clusters = [], isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['infra-clusters', endpointId],
    queryFn: () => infrastructureApi.clusters(endpointId),
    staleTime: 60_000,
    enabled: !!endpointId,
  })

  const totalNodes = clusters.reduce((s, c) => s + c.node_count, 0)
  const totalVMsOn = clusters.reduce((s, c) => s + c.vm_on, 0)
  const totalVMsOff = clusters.reduce((s, c) => s + c.vm_off, 0)
  const totalCores = clusters.reduce((s, c) => s + c.total_cpu_cores, 0)
  const totalMemGiB = clusters.reduce((s, c) => s + (c.memory_capacity_gib || c.total_memory_gb), 0)
  const totalStorageGiB = clusters.reduce((s, c) => s + c.storage_capacity_gib, 0)
  const totalDiskGB = clusters.reduce((s, c) => s + c.total_disk_gb, 0)
  const totalCpuHz = clusters.reduce((s, c) => s + c.cpu_capacity_hz, 0)

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">Live cluster data from Prism Central, enriched with inventory</p>
        <button
          onClick={() => refetch()}
          disabled={isFetching}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-primary-600 bg-primary-50 hover:bg-primary-100 rounded-xl transition-colors disabled:opacity-50"
        >
          <RefreshCw size={12} className={isFetching ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {/* Aggregate summary row */}
      {clusters.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: 'Clusters', value: clusters.length, icon: Server, color: 'text-blue-600', bg: 'bg-blue-50' },
            { label: 'Total Nodes', value: totalNodes, icon: Monitor, color: 'text-violet-600', bg: 'bg-violet-50' },
            { label: 'VMs On', value: totalVMsOn, icon: Power, color: 'text-emerald-600', bg: 'bg-emerald-50' },
            { label: 'VMs Off', value: totalVMsOff, icon: PowerOff, color: 'text-slate-500', bg: 'bg-slate-100' },
          ].map(({ label, value, icon: Icon, color, bg }) => (
            <div key={label} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-card flex items-center gap-3">
              <div className={clsx('w-9 h-9 rounded-xl flex items-center justify-center', bg)}>
                <Icon size={16} className={color} />
              </div>
              <div>
                <div className="text-xl font-bold text-slate-800">{value}</div>
                <div className="text-[10px] text-slate-400">{label}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Aggregate resource row */}
      {(totalCores > 0 || totalMemGiB > 0 || totalStorageGiB > 0 || totalCpuHz > 0) && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-card p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
          {(totalCpuHz > 0 || totalCores > 0) && (
            <div className="flex items-center gap-3">
              <Cpu size={16} className="text-blue-500 shrink-0" />
              <div>
                <div className="text-sm font-bold text-slate-800">
                  {totalCpuHz > 0 ? fmtVal(Math.round(totalCpuHz / 1_000_000), ' MHz') : `${totalCores.toLocaleString()} cores`}
                </div>
                <div className="text-[10px] text-slate-400">Total CPU capacity</div>
              </div>
            </div>
          )}
          {totalMemGiB > 0 && (
            <div className="flex items-center gap-3">
              <MemoryStick size={16} className="text-violet-500 shrink-0" />
              <div>
                <div className="text-sm font-bold text-slate-800">{fmtVal(totalMemGiB, ' GiB')}</div>
                <div className="text-[10px] text-slate-400">Total RAM capacity</div>
              </div>
            </div>
          )}
          {(totalStorageGiB > 0 || totalDiskGB > 0) && (
            <div className="flex items-center gap-3">
              <HardDrive size={16} className="text-amber-500 shrink-0" />
              <div>
                <div className="text-sm font-bold text-slate-800">
                  {totalStorageGiB > 0 ? fmtVal(totalStorageGiB, ' GiB') : `${totalDiskGB.toLocaleString()} GB`}
                </div>
                <div className="text-[10px] text-slate-400">
                  {totalStorageGiB > 0 ? 'Total storage capacity' : 'Provisioned disk (all VMs)'}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 size={20} className="animate-spin text-slate-300" /></div>
      ) : isError ? (
        <div className="text-center py-12 bg-red-50 rounded-2xl border border-red-200">
          <AlertTriangle size={20} className="text-red-400 mx-auto mb-2" />
          <p className="text-sm font-semibold text-red-700">Failed to load cluster data</p>
          <p className="text-xs text-red-500 mt-1">{(error as Error)?.message}</p>
        </div>
      ) : clusters.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-3xl border border-slate-200">
          <Server size={22} className="text-slate-300 mx-auto mb-2" />
          <p className="text-sm text-slate-400">No clusters found</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {clusters.map(c => <ClusterCard key={c.uuid || c.name} cluster={c} />)}
        </div>
      )}
    </div>
  )
}

// ─── Projects tab ─────────────────────────────────────────────────────────────

function ProjectCard({ project }: { project: ProjectSummary }) {
  const hasQuota = project.quota_vcpus || project.quota_memory_gb || project.quota_storage_gb
  const isUnassigned = project.uuid === ''

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-card p-4 space-y-3">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className={clsx('w-7 h-7 rounded-xl flex items-center justify-center shrink-0',
            isUnassigned ? 'bg-slate-100' : 'bg-amber-100')}>
            <FolderOpen size={13} className={isUnassigned ? 'text-slate-400' : 'text-amber-600'} />
          </div>
          <div>
            <span className="text-sm font-bold text-slate-800">{project.name}</span>
            {project.description && (
              <p className="text-[10px] text-slate-400 mt-0.5">{project.description}</p>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-600">
              <Power size={10} /> {project.vm_on}
            </span>
            <span className="text-slate-300">·</span>
            <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-400">
              <PowerOff size={10} /> {project.vm_off}
            </span>
            <span className="text-slate-300">·</span>
            <span className="text-[11px] font-bold text-slate-600">{project.vm_total} VMs</span>
          </div>
        </div>
      </div>

      {/* Resource summary */}
      <div className="grid grid-cols-3 gap-2 pt-0.5">
        <div className="text-center p-2 rounded-xl bg-slate-50">
          <div className="flex items-center justify-center gap-1 mb-0.5">
            <Cpu size={10} className="text-blue-500" />
            <span className="text-[10px] text-slate-400">vCPUs</span>
          </div>
          <div className="text-sm font-bold text-slate-700">{project.total_vcpus}</div>
        </div>
        <div className="text-center p-2 rounded-xl bg-slate-50">
          <div className="flex items-center justify-center gap-1 mb-0.5">
            <MemoryStick size={10} className="text-violet-500" />
            <span className="text-[10px] text-slate-400">RAM</span>
          </div>
          <div className="text-sm font-bold text-slate-700">{project.total_memory_gb} GB</div>
        </div>
        <div className="text-center p-2 rounded-xl bg-slate-50">
          <div className="flex items-center justify-center gap-1 mb-0.5">
            <HardDrive size={10} className="text-amber-500" />
            <span className="text-[10px] text-slate-400">Disk</span>
          </div>
          <div className="text-sm font-bold text-slate-700">{project.total_disk_gb.toLocaleString()} GB</div>
        </div>
      </div>

      {/* Quota bars */}
      {hasQuota && (
        <div className="space-y-2 pt-1">
          {project.quota_vcpus && (
            <QuotaBar used={project.total_vcpus} quota={project.quota_vcpus} label="vCPU quota" />
          )}
          {project.quota_memory_gb && (
            <QuotaBar used={project.total_memory_gb} quota={project.quota_memory_gb} label="Memory quota" unit=" GB" />
          )}
          {project.quota_storage_gb && (
            <QuotaBar used={project.total_disk_gb} quota={project.quota_storage_gb} label="Storage quota" unit=" GB" />
          )}
        </div>
      )}

      {/* Cluster tags */}
      {project.clusters.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {project.clusters.map(c => (
            <span key={c} className="badge text-[9px] bg-blue-50 text-blue-600">
              <Server size={8} className="inline mr-0.5" />{c}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function ProjectsTab({ endpointId }: { endpointId: string }) {
  const { data: projects = [], isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['infra-projects', endpointId],
    queryFn: () => infrastructureApi.projects(endpointId),
    staleTime: 60_000,
    enabled: !!endpointId,
  })

  const totalVMs = projects.reduce((s, p) => s + p.vm_total, 0)
  const totalVCPUs = projects.reduce((s, p) => s + p.total_vcpus, 0)
  const totalMemGB = projects.reduce((s, p) => s + p.total_memory_gb, 0)
  const totalDiskGB = projects.reduce((s, p) => s + p.total_disk_gb, 0)

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">Project inventory from Nutanix with quota utilization</p>
        <button
          onClick={() => refetch()}
          disabled={isFetching}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-primary-600 bg-primary-50 hover:bg-primary-100 rounded-xl transition-colors disabled:opacity-50"
        >
          <RefreshCw size={12} className={isFetching ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {projects.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {[
            { label: 'Projects', value: projects.length, icon: FolderOpen, color: 'text-amber-600', bg: 'bg-amber-50' },
            { label: 'Total VMs', value: totalVMs, icon: Monitor, color: 'text-blue-600', bg: 'bg-blue-50' },
            { label: 'Total vCPUs', value: totalVCPUs, icon: Cpu, color: 'text-violet-600', bg: 'bg-violet-50' },
            { label: 'Total RAM', value: `${totalMemGB.toLocaleString()} GB`, icon: MemoryStick, color: 'text-emerald-600', bg: 'bg-emerald-50' },
            { label: 'Total Disk', value: `${totalDiskGB.toLocaleString()} GB`, icon: HardDrive, color: 'text-amber-500', bg: 'bg-amber-50' },
          ].map(({ label, value, icon: Icon, color, bg }) => (
            <div key={label} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-card flex items-center gap-3">
              <div className={clsx('w-9 h-9 rounded-xl flex items-center justify-center', bg)}>
                <Icon size={16} className={color} />
              </div>
              <div>
                <div className="text-xl font-bold text-slate-800">{value}</div>
                <div className="text-[10px] text-slate-400">{label}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 size={20} className="animate-spin text-slate-300" /></div>
      ) : isError ? (
        <div className="text-center py-12 bg-red-50 rounded-2xl border border-red-200">
          <AlertTriangle size={20} className="text-red-400 mx-auto mb-2" />
          <p className="text-sm font-semibold text-red-700">Failed to load project data</p>
          <p className="text-xs text-red-500 mt-1">{(error as Error)?.message}</p>
        </div>
      ) : projects.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-3xl border border-slate-200">
          <FolderOpen size={22} className="text-slate-300 mx-auto mb-2" />
          <p className="text-sm text-slate-400">No projects found</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {projects.map(p => <ProjectCard key={p.uuid || p.name} project={p} />)}
        </div>
      )}
    </div>
  )
}

// ─── Insights chat tab ────────────────────────────────────────────────────────

const SUGGESTED = [
  'How many VMs are running?',
  'What are the active insights?',
  'Which project uses the most resources?',
  'Show me a summary of cluster capacity',
]

function InsightsChatTab({ endpointId, endpoints }: { endpointId: string; endpoints: Endpoint[] }) {
  const [messages, setMessages] = useState<{ role: 'user' | 'assistant'; content: string }[]>([])
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const endpoint = endpoints.find(e => e.id === endpointId)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isLoading])

  const send = async (text?: string) => {
    const msg = (text ?? input).trim()
    if (!msg || isLoading) return
    const next = [...messages, { role: 'user' as const, content: msg }]
    setMessages(next)
    setInput('')
    setIsLoading(true)
    try {
      const data = await insightsApi.chat(endpointId, msg, messages)
      setMessages([...next, { role: 'assistant', content: data.message }])
    } catch (e: unknown) {
      const err = e as { message?: string }
      setMessages([...next, { role: 'assistant', content: `Error: ${err.message ?? 'Unknown error'}` }])
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="flex flex-col" style={{ height: '600px' }}>
      {/* Scope badge */}
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-blue-50 text-blue-600 text-xs font-semibold">
          <Server size={11} /> {endpoint?.name ?? endpointId}
        </span>
        <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-50 text-amber-600 text-xs font-semibold">
          Read-only · No actions
        </span>
        <span className="text-xs text-slate-400">Ask about infrastructure, VMs, clusters, projects, insights</span>
      </div>

      {/* Message list */}
      <div className="flex-1 overflow-y-auto bg-slate-50 dark:bg-slate-900 rounded-2xl p-4 mb-3 space-y-3">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full py-8 text-center">
            <div className="w-12 h-12 rounded-2xl bg-primary-100 flex items-center justify-center mb-3">
              <MessageSquare size={20} className="text-primary-500" />
            </div>
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1">
              Insights Assistant
            </p>
            <p className="text-xs text-slate-400 mb-4">
              Scoped to <span className="font-medium text-slate-600">{endpoint?.name}</span>
            </p>
            <div className="flex flex-wrap gap-2 justify-center max-w-md">
              {SUGGESTED.map(q => (
                <button
                  key={q}
                  onClick={() => send(q)}
                  className="text-xs px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 rounded-xl text-slate-600 dark:text-slate-300 hover:border-primary-300 hover:text-primary-600 transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={clsx('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
            <div className={clsx(
              'max-w-[80%] rounded-2xl px-4 py-2.5 text-sm',
              m.role === 'user'
                ? 'bg-primary-500 text-white rounded-tr-sm'
                : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-tl-sm'
            )}>
              {m.role === 'assistant'
                ? <ReactMarkdown className="prose prose-sm dark:prose-invert max-w-none">{m.content}</ReactMarkdown>
                : m.content}
            </div>
          </div>
        ))}
        {isLoading && (
          <div className="flex justify-start">
            <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl rounded-tl-sm px-4 py-3">
              <div className="flex gap-1">
                {[0, 1, 2].map(i => (
                  <div key={i} className="w-1.5 h-1.5 rounded-full bg-slate-300 animate-bounce"
                    style={{ animationDelay: `${i * 0.15}s` }} />
                ))}
              </div>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="flex gap-2">
        <textarea
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          placeholder="Ask about clusters, VMs, projects, insights…"
          rows={2}
          className="flex-1 resize-none rounded-xl border border-slate-200 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-200 focus:border-primary-300"
        />
        <button
          onClick={() => send()}
          disabled={!input.trim() || isLoading}
          className="px-4 rounded-xl bg-primary-500 text-white font-semibold hover:bg-primary-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <Send size={16} />
        </button>
      </div>
    </div>
  )
}

// ─── Page shell ───────────────────────────────────────────────────────────────

const TABS = [
  { id: 'insights', label: 'VM Insights', icon: Lightbulb },
  { id: 'clusters', label: 'Clusters', icon: Server },
  { id: 'projects', label: 'Projects', icon: FolderOpen },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
] as const

type TabId = typeof TABS[number]['id']

export default function InsightsPage() {
  const [activeTab, setActiveTab] = useState<TabId>('insights')
  const [selectedEndpointId, setSelectedEndpointId] = useState<string>('')

  const { data: endpoints = [] } = useQuery({
    queryKey: ['endpoints'],
    queryFn: endpointsApi.list,
    staleTime: 300_000,
  })

  // Auto-select first endpoint
  useEffect(() => {
    if (!selectedEndpointId && endpoints.length > 0) {
      setSelectedEndpointId(endpoints[0].id)
    }
  }, [endpoints, selectedEndpointId])

  const tabIcons = { insights: Lightbulb, clusters: Server, projects: FolderOpen }

  return (
    <div className="flex-1 overflow-y-auto bg-surface-50 dark:bg-slate-900">
      {/* Page header */}
      <div className="bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Lightbulb size={20} className="text-amber-500" />
              SDI Agent Insights
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">VM recommendations, cluster health, and project utilization</p>
          </div>
          {/* Endpoint selector — shown for infrastructure and chat tabs */}
          {activeTab !== 'insights' && (
            <EndpointPicker
              endpoints={endpoints.filter(e => e.is_active)}
              value={selectedEndpointId}
              onChange={setSelectedEndpointId}
            />
          )}
        </div>

        {/* Tab bar */}
        <div className="max-w-5xl mx-auto flex gap-1 mt-3">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={clsx(
                'flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-xl transition-all',
                activeTab === id
                  ? 'bg-primary-50 text-primary-600 dark:bg-primary-900/30 dark:text-primary-400'
                  : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
              )}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab content */}
      <div className="max-w-5xl mx-auto px-6 py-6">
        {activeTab === 'insights' && <InsightsTab />}
        {activeTab === 'clusters' && selectedEndpointId && <ClustersTab endpointId={selectedEndpointId} />}
        {activeTab === 'projects' && selectedEndpointId && <ProjectsTab endpointId={selectedEndpointId} />}
        {activeTab === 'chat' && selectedEndpointId && (
          <InsightsChatTab endpointId={selectedEndpointId} endpoints={endpoints} />
        )}
        {activeTab !== 'insights' && !selectedEndpointId && (
          <div className="text-center py-16">
            <Server size={22} className="text-slate-300 mx-auto mb-2" />
            <p className="text-sm text-slate-400">No active endpoints configured</p>
          </div>
        )}
      </div>
    </div>
  )
}
