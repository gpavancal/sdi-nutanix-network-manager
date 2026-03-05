import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft, Clock, Shield,
  ChevronLeft, ChevronRight, Trash2, Power,
} from 'lucide-react'
import { clsx } from 'clsx'
import { threadsApi } from '../api/client'
import ChatWindow from '../components/chat/ChatWindow'
import VMSearch from '../components/vm/VMSearch'
import LogSection from '../components/thread/LogSection'
import ApprovalCard from '../components/thread/ApprovalCard'
import DayTwoOps from '../components/thread/DayTwoOps'

type Panel = 'logs' | 'approvals' | 'day2'

export default function ThreadPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [leftCollapsed, setLeftCollapsed]   = useState(false)
  const [rightCollapsed, setRightCollapsed] = useState(false)
  const [activePanel, setActivePanel]       = useState<Panel>('logs')

  const { data: thread, isLoading } = useQuery({
    queryKey: ['thread', id],
    queryFn: () => threadsApi.get(id!),
    refetchInterval: 5000,
    enabled: !!id,
  })

  /* Pending changes — drives the notification badge on the Approvals tab */
  const { data: pendingChanges = [] } = useQuery({
    queryKey: ['changes', id],
    queryFn: () => threadsApi.getChanges(id!),
    refetchInterval: 3000,
    enabled: !!id && !!thread,
    select: (data) => data.filter(c => ['pending', 'validated'].includes(c.status)),
  })
  const pendingCount = pendingChanges.length

  const deleteMutation = useMutation({
    mutationFn: () => threadsApi.delete(id!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['threads'] })
      navigate('/')
    },
  })

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        {/* Branded spinner */}
        <div className="flex flex-col items-center gap-3">
          <div
            className="w-10 h-10 rounded-2xl flex items-center justify-center"
            style={{ background: 'linear-gradient(135deg, #2563eb, #1d4ed8)', boxShadow: '0 4px 16px rgba(37,99,235,0.4)' }}
          >
            <div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
          </div>
          <p className="text-xs text-slate-400 font-medium">Loading thread…</p>
        </div>
      </div>
    )
  }

  if (!thread) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="text-center">
          <p className="text-slate-600 mb-2">Thread not found</p>
          <button onClick={() => navigate('/')} className="btn-secondary">
            <ArrowLeft size={14} />
            Go Back
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full">
      {/* ── Thread Header ── */}
      <header className="bg-white border-b border-slate-200/80 px-4 py-3 flex items-center gap-3 shrink-0 shadow-[0_1px_3px_0_rgb(0,0,0,0.04)]">
        <button
          onClick={() => navigate('/')}
          className="w-8 h-8 flex items-center justify-center rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-all duration-150"
        >
          <ArrowLeft size={15} />
        </button>

        <div className="flex-1 min-w-0">
          <h1 className="text-sm font-bold text-slate-800 truncate">{thread.title}</h1>
          <div className="flex items-center gap-2 mt-0.5">
            {thread.vm_uuids && thread.vm_uuids.length > 1 ? (
              <span className="text-xs text-primary-600 font-semibold">
                {thread.vm_uuids.length} VMs selected
              </span>
            ) : thread.vm_name ? (
              <span className="text-xs text-primary-600 font-semibold">{thread.vm_name}</span>
            ) : null}
            {thread.project && (
              <span className="badge bg-slate-100 text-slate-500 text-[10px]">{thread.project}</span>
            )}
          </div>
        </div>

        {/* ── Panel tabs with notification badge ── */}
        <div className="flex items-center gap-0.5 bg-slate-100 rounded-2xl p-1">
          {([
            { id: 'logs'      as Panel, icon: <Clock  size={12} />, label: 'Activity'  },
            { id: 'approvals' as Panel, icon: <Shield size={12} />, label: 'Approvals' },
            { id: 'day2'      as Panel, icon: <Power  size={12} />, label: 'Day-2'     },
          ] as const).map(({ id: panelId, icon, label }) => (
            <button
              key={panelId}
              onClick={() => { setActivePanel(panelId); setRightCollapsed(false) }}
              className={clsx(
                'relative flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-150',
                activePanel === panelId && !rightCollapsed
                  ? 'bg-white text-slate-800 shadow-sm'
                  : 'text-slate-400 hover:text-slate-600'
              )}
            >
              {/* Notification badge on Approvals tab */}
              <span className="relative inline-flex items-center">
                {icon}
                {panelId === 'approvals' && pendingCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[14px] h-3.5 bg-red-500 text-white text-[8px] font-bold rounded-full flex items-center justify-center px-0.5 badge-pulse">
                    {pendingCount > 9 ? '9+' : pendingCount}
                  </span>
                )}
              </span>
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>

        <button
          onClick={() => {
            if (confirm('Delete this thread? This action cannot be undone.')) {
              deleteMutation.mutate()
            }
          }}
          className="w-8 h-8 flex items-center justify-center rounded-xl hover:bg-red-50 text-slate-300 hover:text-red-500 transition-all duration-150"
          title="Delete thread"
        >
          <Trash2 size={14} />
        </button>
      </header>

      {/* ── Main Content ── */}
      <div className="flex-1 flex min-h-0">
        {/* Left: VM Search */}
        <div className={clsx(
          'flex flex-col border-r border-slate-200 transition-all duration-200 shrink-0',
          leftCollapsed ? 'w-0 overflow-hidden' : 'w-56'
        )}>
          <VMSearch thread={thread} />
        </div>

        {/* Collapse left toggle */}
        <button
          onClick={() => setLeftCollapsed(!leftCollapsed)}
          className="shrink-0 w-3.5 bg-slate-100/80 hover:bg-slate-200 border-r border-slate-200 flex items-center justify-center text-slate-300 hover:text-slate-500 transition-all"
          title={leftCollapsed ? 'Expand VM search' : 'Collapse VM search'}
        >
          {leftCollapsed ? <ChevronRight size={10} /> : <ChevronLeft size={10} />}
        </button>

        {/* Center: Chat */}
        <div className="flex-1 min-w-0 flex flex-col">
          <ChatWindow thread={thread} />
        </div>

        {/* Collapse right toggle */}
        <button
          onClick={() => setRightCollapsed(!rightCollapsed)}
          className="shrink-0 w-3.5 bg-slate-100/80 hover:bg-slate-200 border-l border-slate-200 flex items-center justify-center text-slate-300 hover:text-slate-500 transition-all"
          title={rightCollapsed ? 'Expand panel' : 'Collapse panel'}
        >
          {rightCollapsed ? <ChevronLeft size={10} /> : <ChevronRight size={10} />}
        </button>

        {/* Right: Activity / Approvals / Day-2 */}
        <div className={clsx(
          'flex flex-col border-l border-slate-200 transition-all duration-200 shrink-0',
          rightCollapsed ? 'w-0 overflow-hidden' : 'w-72'
        )}>
          {activePanel === 'logs'      && <LogSection    threadId={thread.id} />}
          {activePanel === 'approvals' && <ApprovalCard  threadId={thread.id} endpointId={thread.endpoint_id ?? undefined} />}
          {activePanel === 'day2'      && <DayTwoOps     thread={thread}      />}
        </div>
      </div>
    </div>
  )
}
