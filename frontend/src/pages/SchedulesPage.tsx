import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Clock, Plus, Trash2, Play, Power, RefreshCw, Camera, Loader2, ToggleLeft, ToggleRight } from 'lucide-react'
import { clsx } from 'clsx'
import { relativeTime } from '../utils/time'
import { schedulesApi, endpointsApi } from '../api/client'
import type { Schedule, Endpoint } from '../types'

const OPS = [
  { value: 'reboot',    label: 'Reboot',    icon: RefreshCw },
  { value: 'shutdown',  label: 'Shutdown',  icon: Power },
  { value: 'power_on',  label: 'Power On',  icon: Play },
  { value: 'snapshot',  label: 'Snapshot',  icon: Camera },
]

const CRON_PRESETS = [
  { label: 'Every day at midnight',  value: '0 0 * * *' },
  { label: 'Every Sunday at 02:00',  value: '0 2 * * 0' },
  { label: 'Every hour',             value: '0 * * * *' },
  { label: 'Every Monday at 06:00',  value: '0 6 * * 1' },
  { label: 'Custom...',              value: '' },
]

function CreateScheduleModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const [form, setForm] = useState({
    endpoint_id: '', vm_uuid: '', vm_name: '',
    operation: 'reboot', cron_expr: '0 0 * * *',
    label: '', snapshot_name_prefix: '', enabled: true,
  })
  const [cronPreset, setCronPreset] = useState('0 0 * * *')

  const { data: endpoints = [] } = useQuery({ queryKey: ['endpoints'], queryFn: endpointsApi.list })
  const { data: vms = [] } = useQuery({
    queryKey: ['endpoint-vms', form.endpoint_id],
    queryFn: () => endpointsApi.listVMs(form.endpoint_id),
    enabled: !!form.endpoint_id,
  })

  const createMutation = useMutation({
    mutationFn: schedulesApi.create,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['schedules'] }); onClose() },
  })

  const set = (k: string, v: unknown) => setForm(f => ({ ...f, [k]: v }))

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-slate-800 rounded-3xl shadow-card-lg w-full max-w-md p-6 animate-slide-up">
        <h2 className="text-base font-bold text-slate-800 dark:text-slate-100 mb-4">New Scheduled Operation</h2>

        <div className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">Cluster / Endpoint</label>
            <select className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-sm px-3 py-2 text-slate-800 dark:text-slate-100"
              value={form.endpoint_id} onChange={e => set('endpoint_id', e.target.value)}>
              <option value="">Select endpoint...</option>
              {endpoints.map(ep => <option key={ep.id} value={ep.id}>{ep.name}</option>)}
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">Virtual Machine</label>
            <select className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-sm px-3 py-2 text-slate-800 dark:text-slate-100"
              value={form.vm_uuid}
              onChange={e => {
                const vm = vms.find(v => v.vm_uuid === e.target.value)
                set('vm_uuid', e.target.value)
                if (vm) set('vm_name', vm.vm_name)
              }}
              disabled={!form.endpoint_id}>
              <option value="">Select VM...</option>
              {vms.map(vm => <option key={vm.vm_uuid} value={vm.vm_uuid}>{vm.vm_name}</option>)}
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">Operation</label>
            <div className="mt-1 grid grid-cols-4 gap-1.5">
              {OPS.map(({ value, label, icon: Icon }) => (
                <button key={value}
                  onClick={() => set('operation', value)}
                  className={clsx(
                    'flex flex-col items-center gap-1 py-2 rounded-xl text-[10px] font-semibold border transition-all',
                    form.operation === value
                      ? 'bg-primary-500 text-white border-primary-500'
                      : 'bg-slate-50 dark:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-600 hover:border-primary-300'
                  )}>
                  <Icon size={12} />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {form.operation === 'snapshot' && (
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">Snapshot name prefix</label>
              <input className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-sm px-3 py-2 text-slate-800 dark:text-slate-100"
                placeholder="auto-snap" value={form.snapshot_name_prefix}
                onChange={e => set('snapshot_name_prefix', e.target.value)} />
            </div>
          )}

          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">Schedule (cron)</label>
            <select className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-sm px-3 py-2 text-slate-800 dark:text-slate-100 mb-1"
              value={cronPreset}
              onChange={e => { setCronPreset(e.target.value); if (e.target.value) set('cron_expr', e.target.value) }}>
              {CRON_PRESETS.map(p => <option key={p.value || 'custom'} value={p.value}>{p.label}</option>)}
            </select>
            <input className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-sm px-3 py-2 font-mono text-slate-800 dark:text-slate-100"
              placeholder="0 0 * * *" value={form.cron_expr}
              onChange={e => { set('cron_expr', e.target.value); setCronPreset('') }} />
            <p className="text-[10px] text-slate-400 mt-0.5">Format: minute hour day month weekday (UTC)</p>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">Label (optional)</label>
            <input className="mt-1 w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-sm px-3 py-2 text-slate-800 dark:text-slate-100"
              placeholder="Weekly maintenance window" value={form.label}
              onChange={e => set('label', e.target.value)} />
          </div>
        </div>

        {createMutation.isError && (
          <p className="text-xs text-red-600 mt-2">{String((createMutation.error as Error).message)}</p>
        )}

        <div className="flex gap-2 mt-5">
          <button onClick={onClose} className="flex-1 py-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-700 rounded-xl hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors">
            Cancel
          </button>
          <button
            onClick={() => createMutation.mutate(form as never)}
            disabled={!form.endpoint_id || !form.vm_uuid || !form.cron_expr || createMutation.isPending}
            className="flex-1 py-2.5 text-sm font-bold text-white rounded-xl transition-all active:scale-95 disabled:opacity-50"
            style={{ background: 'linear-gradient(135deg,#2563eb,#1d4ed8)' }}>
            {createMutation.isPending ? <Loader2 size={14} className="animate-spin mx-auto" /> : 'Create Schedule'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function SchedulesPage() {
  const qc = useQueryClient()
  const [showCreate, setShowCreate] = useState(false)

  const { data: schedules = [], isLoading } = useQuery({
    queryKey: ['schedules'],
    queryFn: schedulesApi.list,
    refetchInterval: 15_000,
  })

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      schedulesApi.update(id, { enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['schedules'] }),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => {
      if (!window.confirm('Delete this schedule? This cannot be undone.')) {
        return Promise.reject(new Error('cancelled'))
      }
      return schedulesApi.delete(id)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['schedules'] }),
  })

  const runNowMutation = useMutation({
    mutationFn: schedulesApi.runNow,
    onSuccess: () => setTimeout(() => qc.invalidateQueries({ queryKey: ['schedules'] }), 3000),
  })

  const opIcon = (op: string) => {
    const found = OPS.find(o => o.value === op)
    return found ? <found.icon size={11} /> : <Clock size={11} />
  }

  return (
    <div className="flex-1 overflow-y-auto bg-surface-50 dark:bg-slate-900 p-6">
      {showCreate && <CreateScheduleModal onClose={() => setShowCreate(false)} />}
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Clock size={20} className="text-primary-500" />
              Scheduled Operations
            </h1>
            <p className="text-sm text-slate-500 mt-0.5">Automate recurring VM tasks with CRON schedules</p>
          </div>
          <button
            onClick={() => setShowCreate(true)}
            className="flex items-center gap-2 px-3 py-2 text-xs font-bold text-white rounded-xl transition-all active:scale-95"
            style={{ background: 'linear-gradient(135deg,#2563eb,#1d4ed8)' }}>
            <Plus size={12} /> New Schedule
          </button>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-12"><Loader2 size={20} className="animate-spin text-slate-300" /></div>
        ) : schedules.length === 0 ? (
          <div className="text-center py-16 bg-white dark:bg-slate-800 rounded-3xl border border-slate-200 dark:border-slate-700">
            <div className="w-14 h-14 bg-primary-100 rounded-2xl flex items-center justify-center mx-auto mb-3">
              <Clock size={22} className="text-primary-500" />
            </div>
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">No schedules yet</p>
            <p className="text-xs text-slate-400 mt-1 mb-4">Create your first scheduled operation to automate VM tasks.</p>
            <button onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white rounded-xl"
              style={{ background: 'linear-gradient(135deg,#2563eb,#1d4ed8)' }}>
              <Plus size={12} /> Create Schedule
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {schedules.map(s => (
              <div key={s.id} className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-card p-4 flex items-start gap-4">
                <div className={clsx('w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
                  s.enabled ? 'bg-primary-100 text-primary-600' : 'bg-slate-100 text-slate-400')}>
                  {opIcon(s.operation)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-slate-800 dark:text-slate-100">{s.label || `${s.operation} — ${s.vm_name}`}</span>
                    <span className={clsx('badge text-[10px]', s.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500')}>
                      {s.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                    {s.last_run_status && (
                      <span className={clsx('badge text-[10px]',
                        s.last_run_status === 'success' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700')}>
                        Last: {s.last_run_status}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    <span className="font-mono bg-slate-100 dark:bg-slate-700 px-1 py-0.5 rounded text-slate-700 dark:text-slate-300">{s.cron_expr}</span>
                    {' · '}{s.vm_name || s.vm_uuid}
                    {s.last_run_at && ` · Last run ${relativeTime(s.last_run_at)}`}
                  </p>
                  {s.last_run_result && (
                    <p className="text-[10px] text-slate-400 mt-0.5 truncate">{s.last_run_result}</p>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button onClick={() => runNowMutation.mutate(s.id)} disabled={runNowMutation.isPending}
                    title="Run now" className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-primary-500 hover:bg-primary-50 dark:hover:bg-primary-900/30 transition-all">
                    <Play size={11} />
                  </button>
                  <button onClick={() => toggleMutation.mutate({ id: s.id, enabled: !s.enabled })}
                    title={s.enabled ? 'Disable' : 'Enable'} className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-primary-500 hover:bg-primary-50 dark:hover:bg-primary-900/30 transition-all">
                    {s.enabled ? <ToggleRight size={14} className="text-primary-500" /> : <ToggleLeft size={14} />}
                  </button>
                  <button onClick={() => deleteMutation.mutate(s.id)}
                    title="Delete" className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 transition-all">
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
