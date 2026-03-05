import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  MessageSquare, Plus, Server, Settings,
  ArrowRight, Clock, AlertCircle, Loader2,
  Activity, Zap, ChevronRight,
} from 'lucide-react'
import { relativeTime } from '../utils/time'
import { threadsApi, endpointsApi } from '../api/client'
import { SkeletonRow, SkeletonEndpointRow } from '../components/ui/Skeleton'

/** Counts from 0 → target on mount using requestAnimationFrame */
function useCountUp(target: number, duration = 900) {
  const [current, setCurrent] = useState(0)
  const startRef = useRef<number | null>(null)
  const rafRef   = useRef<number>(0)

  useEffect(() => {
    if (target === 0) { setCurrent(0); return }
    startRef.current = null

    const step = (timestamp: number) => {
      if (startRef.current === null) startRef.current = timestamp
      const progress = Math.min((timestamp - startRef.current) / duration, 1)
      // Ease-out cubic
      const eased = 1 - Math.pow(1 - progress, 3)
      setCurrent(Math.round(eased * target))
      if (progress < 1) rafRef.current = requestAnimationFrame(step)
    }

    rafRef.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafRef.current)
  }, [target, duration])

  return current
}

export default function Dashboard() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { data: threads = [], isLoading: loadingThreads } = useQuery({
    queryKey: ['threads'],
    queryFn: threadsApi.list,
  })
  const { data: endpoints = [], isLoading: loadingEndpoints } = useQuery({
    queryKey: ['endpoints'],
    queryFn: endpointsApi.list,
  })

  const createThread = useMutation({
    mutationFn: () => threadsApi.create({ title: 'New Thread' }),
    onSuccess: (thread) => {
      qc.invalidateQueries({ queryKey: ['threads'] })
      navigate(`/thread/${thread.id}`)
    },
    onError: (err: Error) => {
      alert(`Failed to create thread: ${err.message || 'Unknown error'}`)
    },
  })

  return (
    <div className="flex-1 overflow-y-auto bg-surface-100">
      {/* ── Hero Header ── */}
      <div
        className="px-8 py-7 border-b border-slate-200/80"
        style={{ background: 'linear-gradient(135deg, #ffffff 0%, #eef5ff 100%)' }}
      >
        {/* Subtle dot-grid decoration */}
        <div
          className="absolute inset-0 opacity-[0.035] pointer-events-none"
          style={{
            backgroundImage: 'radial-gradient(circle, #1d4ed8 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />
        <div className="relative max-w-6xl mx-auto flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="badge bg-primary-100 text-primary-700 text-[10px]">
                <span className="w-1.5 h-1.5 rounded-full bg-primary-500 animate-pulse" />
                Live
              </span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Operations Dashboard</h1>
            <p className="text-sm text-slate-500 mt-0.5 font-medium">
              SDI Nutanix VM Manager — Infrastructure Control Center
            </p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => navigate('/config')} className="btn-secondary">
              <Settings size={14} />
              Configuration
            </button>
            <button
              onClick={() => createThread.mutate()}
              disabled={createThread.isPending}
              className="btn-primary"
            >
              {createThread.isPending ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              New Thread
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-8 py-6 space-y-6">
        {/* ── Stat Cards ── */}
        <div className="grid grid-cols-3 gap-4">
          <StatCard
            icon={<MessageSquare size={18} />}
            label="Active Threads"
            value={threads.filter(t => t.status === 'active').length}
            sublabel="AI-managed conversations"
            bg="bg-blue-50"
            text="text-blue-600"
            delay={0}
          />
          <StatCard
            icon={<Server size={18} />}
            label="Endpoints"
            value={endpoints.filter(e => e.is_active).length}
            sublabel="Prism Central connections"
            bg="bg-violet-50"
            text="text-violet-600"
            delay={80}
          />
          <StatCard
            icon={<Activity size={18} />}
            label="Sync Interval"
            value={endpoints.length > 0 ? `${endpoints[0].sync_interval}m` : '—'}
            sublabel="VM inventory refresh"
            bg="bg-emerald-50"
            text="text-emerald-600"
            delay={160}
          />
        </div>

        {/* ── Endpoints ── */}
        {(loadingEndpoints || endpoints.length > 0) && (
          <div className="card overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-xl bg-primary-50 flex items-center justify-center">
                  <Server size={13} className="text-primary-600" />
                </div>
                <h2 className="font-semibold text-slate-800">Configured Endpoints</h2>
              </div>
              <button
                onClick={() => navigate('/config')}
                className="flex items-center gap-1 text-xs text-primary-600 hover:text-primary-700 font-semibold transition-colors"
              >
                Manage <ChevronRight size={12} />
              </button>
            </div>
            <div className="divide-y divide-slate-50">
              {loadingEndpoints
                ? [0, 1].map(i => <SkeletonEndpointRow key={i} />)
                : endpoints.map(ep => (
                    <div key={ep.id} className="px-6 py-3.5 flex items-center gap-4 hover:bg-slate-50/70 transition-colors card-shine">
                      <div className="w-8 h-8 rounded-xl bg-primary-50 flex items-center justify-center shrink-0">
                        <Server size={14} className="text-primary-600" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-slate-800">{ep.name}</p>
                        <p className="text-xs text-slate-400 truncate mt-0.5">{ep.url}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {ep.project && (
                          <span className="badge bg-slate-100 text-slate-600">{ep.project}</span>
                        )}
                        <span className="badge bg-blue-50 text-blue-700">
                          <Zap size={9} />{ep.sync_interval}m
                        </span>
                        <span className={`badge ${ep.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${ep.is_active ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
                          {ep.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                    </div>
                  ))
              }
            </div>
          </div>
        )}

        {/* ── Threads ── */}
        <div className="card overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-xl bg-slate-100 flex items-center justify-center">
                <MessageSquare size={13} className="text-slate-600" />
              </div>
              <h2 className="font-semibold text-slate-800">Recent Threads</h2>
            </div>
            <button
              onClick={() => createThread.mutate()}
              className="flex items-center gap-1 text-xs text-primary-600 hover:text-primary-700 font-semibold transition-colors"
            >
              <Plus size={12} /> New Thread
            </button>
          </div>

          {loadingThreads ? (
            <div className="divide-y divide-slate-50">
              {[0, 1, 2].map(i => <SkeletonRow key={i} />)}
            </div>
          ) : threads.length === 0 ? (
            <div className="text-center py-14 px-8">
              <div className="w-14 h-14 rounded-3xl bg-slate-100 flex items-center justify-center mx-auto mb-4">
                <MessageSquare size={22} className="text-slate-400" />
              </div>
              <p className="text-sm font-bold text-slate-700 mb-1">No threads yet</p>
              <p className="text-xs text-slate-400 mb-5 max-w-xs mx-auto leading-relaxed">
                Create a thread to start managing virtual machines with AI assistance
              </p>
              <button onClick={() => createThread.mutate()} className="btn-primary">
                <Plus size={14} /> Create First Thread
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-50">
              {threads.map(thread => (
                <button
                  key={thread.id}
                  onClick={() => navigate(`/thread/${thread.id}`)}
                  className="w-full px-6 py-4 flex items-center gap-4 hover:bg-slate-50/70 transition-all duration-150 text-left group card-shine"
                >
                  <div className={`w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105 ${
                    thread.vm_name ? 'bg-primary-50' : 'bg-slate-100'
                  }`}>
                    <MessageSquare size={14} className={thread.vm_name ? 'text-primary-600' : 'text-slate-400'} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-800 truncate group-hover:text-primary-700 transition-colors">
                      {thread.title}
                    </p>
                    <div className="flex items-center gap-2 mt-0.5">
                      {thread.vm_name && (
                        <span className="text-xs text-primary-600 font-medium">{thread.vm_name}</span>
                      )}
                      {thread.project && (
                        <span className="text-[10px] text-slate-400">· {thread.project}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] text-slate-400 flex items-center gap-1">
                      <Clock size={10} />
                      {relativeTime(thread.created_at)}
                    </span>
                    <ArrowRight size={14} className="text-slate-300 group-hover:text-primary-400 group-hover:translate-x-0.5 transition-all duration-150" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ── Get Started banner ── */}
        {endpoints.length === 0 && !loadingEndpoints && (
          <div
            className="card p-6 overflow-hidden relative border-primary-200 animate-fade-up"
            style={{ background: 'linear-gradient(135deg, #eff6ff 0%, #e0edff 100%)' }}
          >
            <div className="absolute -top-8 -right-8 w-40 h-40 rounded-full bg-primary-200/25 pointer-events-none" />
            <div className="relative flex items-start gap-4">
              <div className="w-11 h-11 rounded-2xl bg-primary-600 flex items-center justify-center shrink-0 shadow-lg shadow-primary-200">
                <AlertCircle size={18} className="text-white" />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 mb-1">Get Started</h3>
                <p className="text-sm text-slate-600 mb-4 max-w-md leading-relaxed">
                  Configure your first Nutanix Prism Central endpoint to begin collecting VM inventory
                  and managing resources through AI.
                </p>
                <button onClick={() => navigate('/config')} className="btn-primary">
                  <Settings size={14} /> Configure First Endpoint
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function StatCard({ icon, label, value, sublabel, bg, text, delay }: {
  icon: React.ReactNode
  label: string
  value: string | number
  sublabel: string
  bg: string
  text: string
  delay: number
}) {
  const isNum     = typeof value === 'number'
  const animated  = useCountUp(isNum ? (value as number) : 0)
  const display   = isNum ? animated : value

  return (
    <div
      className="card p-5 hover:shadow-card-md hover:-translate-y-0.5 transition-all duration-200 card-shine stat-enter"
      style={{ animationDelay: `${delay}ms` }}
    >
      <div className={`w-10 h-10 rounded-2xl ${bg} ${text} flex items-center justify-center mb-3`}>
        {icon}
      </div>
      <p className="text-3xl font-bold text-slate-900 tabular-nums">{display}</p>
      <p className="text-sm font-semibold text-slate-700 mt-0.5">{label}</p>
      <p className="text-xs text-slate-400 mt-0.5">{sublabel}</p>
    </div>
  )
}
