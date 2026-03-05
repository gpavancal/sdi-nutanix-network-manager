import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle, XCircle, Code2, ChevronDown, ChevronUp,
  Clock, Loader2, Shield, RotateCcw,
} from 'lucide-react'
import { clsx } from 'clsx'
import { relativeTime } from '../../utils/time'
import { threadsApi, chatApi } from '../../api/client'
import type { ChangeRequest } from '../../types'
import { useIsOperator } from '../../contexts/AuthContext'

interface Props {
  threadId: string
  endpointId?: string
}

const statusConfig: Record<string, { label: string; bg: string; text: string }> = {
  pending:   { label: 'Pending',   bg: 'bg-slate-100',   text: 'text-slate-600' },
  validated: { label: 'Validated', bg: 'bg-blue-100',    text: 'text-blue-700' },
  approved:  { label: 'Approved',  bg: 'bg-emerald-100', text: 'text-emerald-700' },
  rejected:  { label: 'Rejected',  bg: 'bg-red-100',     text: 'text-red-700' },
  applying:  { label: 'Applying',  bg: 'bg-amber-100',   text: 'text-amber-700' },
  applied:      { label: 'Applied',      bg: 'bg-emerald-100', text: 'text-emerald-700' },
  failed:       { label: 'Failed',       bg: 'bg-red-100',     text: 'text-red-700' },
  rolled_back:  { label: 'Rolled Back',  bg: 'bg-slate-100',   text: 'text-slate-600' },
}

function ChangeCard({ change, threadId, endpointId }: { change: ChangeRequest; threadId: string; endpointId?: string }) {
  const qc = useQueryClient()
  const [showTf, setShowTf] = useState(false)
  const [acting, setActing] = useState(false)
  const isOperator = useIsOperator()

  const status = statusConfig[change.status] || statusConfig.pending
  const isPending = change.status === 'pending' || change.status === 'validated'

  const approveMutation = useMutation({
    mutationFn: () => chatApi.approve(threadId, change.id),
    onMutate: () => setActing(true),
    onSettled: () => setActing(false),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['changes', threadId] })
      qc.invalidateQueries({ queryKey: ['logs', threadId] })
      qc.invalidateQueries({ queryKey: ['messages', threadId] })
      // Refresh VM inventory so power state updates immediately in VMSearch
      if (endpointId) {
        qc.invalidateQueries({ queryKey: ['endpoint-vms', endpointId] })
      }
    },
  })

  const rejectMutation = useMutation({
    mutationFn: () => chatApi.reject(threadId, change.id),
    onMutate: () => setActing(true),
    onSettled: () => setActing(false),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['changes', threadId] })
      qc.invalidateQueries({ queryKey: ['logs', threadId] })
      qc.invalidateQueries({ queryKey: ['messages', threadId] })
    },
  })

  const rollbackMutation = useMutation({
    mutationFn: () => chatApi.rollback(threadId, change.id),
    onMutate: () => setActing(true),
    onSettled: () => setActing(false),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['changes', threadId] })
      qc.invalidateQueries({ queryKey: ['logs', threadId] })
      qc.invalidateQueries({ queryKey: ['messages', threadId] })
    },
  })

  const changeLabel = change.change_type.replace(/_/g, ' ').toUpperCase()

  return (
    <div className={clsx(
      'rounded-2xl border overflow-hidden transition-shadow',
      isPending
        ? 'border-amber-200 shadow-[0_2px_12px_0_rgb(245,158,11,0.12)]'
        : 'border-slate-200 shadow-sm'
    )}>
      {/* Header */}
      <div className={clsx(
        'flex items-center gap-2.5 px-3.5 py-3',
        isPending ? 'bg-gradient-to-r from-amber-50 to-orange-50' : 'bg-slate-50'
      )}>
        <div className={clsx(
          'w-7 h-7 rounded-xl flex items-center justify-center shrink-0',
          isPending ? 'bg-amber-100' : 'bg-slate-200'
        )}>
          <Shield size={12} className={isPending ? 'text-amber-700' : 'text-slate-500'} />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-bold text-slate-800 leading-tight">{changeLabel}</p>
          <p className="text-[10px] text-slate-500 truncate mt-0.5">
            {change.vm_name || change.vm_uuid}
          </p>
        </div>
        <span className={clsx('badge text-[10px]', status.bg, status.text)}>
          {status.label}
        </span>
      </div>

      {/* Change details */}
      <div className="px-3.5 py-2.5 bg-white border-t border-slate-100">
        <div className="grid grid-cols-2 gap-x-4 gap-y-1">
          {Object.entries(change.change_data)
            .filter(([k]) => k !== 'api_changes' && k !== 'operation')
            .map(([k, v]) => (
              <div key={k} className="flex justify-between items-baseline text-[10px]">
                <span className="text-slate-400 capitalize">{k.replace(/_/g, ' ')}</span>
                <span className="font-mono font-semibold text-slate-700 ml-2">{String(v)}</span>
              </div>
            ))}
        </div>
      </div>

      {/* Terraform toggle */}
      {change.terraform_code && (
        <div className="border-t border-slate-100">
          <button
            onClick={() => setShowTf(!showTf)}
            className="flex items-center gap-1.5 w-full px-3.5 py-2 text-[10px] font-semibold text-slate-500 hover:bg-slate-50 hover:text-slate-700 transition-colors"
          >
            <Code2 size={10} />
            Terraform Code
            {showTf ? <ChevronUp size={10} className="ml-auto" /> : <ChevronDown size={10} className="ml-auto" />}
          </button>
          {showTf && (
            <pre className="px-3.5 pb-3 text-[10px] font-mono bg-slate-900 text-slate-100 leading-relaxed max-h-52 overflow-y-auto">
              {change.terraform_code}
            </pre>
          )}
        </div>
      )}

      {/* Supervisor notes */}
      {change.validation_notes && (
        <div className="px-3.5 py-2.5 border-t border-slate-100 bg-blue-50/40">
          <p className="text-[10px] font-bold text-blue-700 mb-0.5 uppercase tracking-wide">Supervisor Notes</p>
          <p className="text-[10px] text-slate-600 leading-relaxed line-clamp-3">{change.validation_notes}</p>
        </div>
      )}

      {/* Applied result */}
      {change.applied_result && (
        <div className="px-3.5 py-2 border-t border-slate-100 bg-slate-50">
          <p className="text-[10px] text-slate-600">{change.applied_result}</p>
        </div>
      )}

      {/* Approval actions */}
      {isPending && isOperator && (
        <div className="flex gap-2 px-3.5 py-3 border-t border-amber-100 bg-amber-50/50">
          <button
            onClick={() => approveMutation.mutate()}
            disabled={acting}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-bold text-white rounded-xl transition-all duration-150 active:scale-95 disabled:opacity-50"
            style={{ background: 'linear-gradient(135deg, #059669, #047857)' }}
          >
            {acting ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle size={12} />}
            Approve & Apply
          </button>
          <button
            onClick={() => rejectMutation.mutate()}
            disabled={acting}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-bold text-red-700 bg-red-100 hover:bg-red-200 rounded-xl transition-all duration-150 active:scale-95 disabled:opacity-50"
          >
            <XCircle size={12} />
            Reject
          </button>
        </div>
      )}
      {isPending && !isOperator && (
        <div className="px-3.5 py-2.5 border-t border-slate-100 bg-slate-50 text-center">
          <p className="text-[10px] text-slate-400">Operator or Admin role required to approve</p>
        </div>
      )}

      {/* Rollback — available on applied resize changes that have a pre-change state */}
      {change.status === 'applied' && change.pre_change_state && change.change_type === 'resize' && (
        <div className="flex px-3.5 py-2.5 border-t border-slate-100 bg-slate-50/50">
          <button
            onClick={() => { if (window.confirm('Roll back this change and restore the VM to its previous state?')) rollbackMutation.mutate() }}
            disabled={acting}
            className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 hover:text-amber-600 transition-colors disabled:opacity-50"
          >
            {acting ? <Loader2 size={10} className="animate-spin" /> : <RotateCcw size={10} />}
            Rollback to previous state
          </button>
        </div>
      )}

      <div className="px-3.5 py-1.5 border-t border-slate-100 bg-white">
        <span className="text-[10px] text-slate-400">
          {relativeTime(change.created_at)}
        </span>
      </div>
    </div>
  )
}

export default function ApprovalCard({ threadId, endpointId }: Props) {
  const { data: changes = [], isLoading } = useQuery({
    queryKey: ['changes', threadId],
    queryFn: () => threadsApi.getChanges(threadId),
    refetchInterval: 2000,
    staleTime: 1000,
  })

  const pending = changes.filter(c => ['pending', 'validated'].includes(c.status))
  const history = changes.filter(c => !['pending', 'validated'].includes(c.status))

  return (
    <div className="flex flex-col h-full bg-white">
      {/* Header */}
      <div className="px-3 py-2.5 border-b border-slate-100 flex items-center gap-2 bg-slate-50/80">
        <div className="w-5 h-5 rounded-lg bg-violet-100 flex items-center justify-center">
          <Shield size={11} className="text-violet-600" />
        </div>
        <span className="text-xs font-bold text-slate-600">Change Requests</span>
        {pending.length > 0 && (
          <span className="ml-auto badge bg-amber-100 text-amber-700 text-[10px]">
            {pending.length} pending
          </span>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
        {isLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 size={14} className="animate-spin text-slate-300" />
          </div>
        ) : changes.length === 0 ? (
          <div className="text-center py-10">
            <div className="w-10 h-10 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto mb-2">
              <Clock size={16} className="text-slate-300" />
            </div>
            <p className="text-xs text-slate-400">No change requests yet</p>
          </div>
        ) : (
          <>
            {pending.map(c => <ChangeCard key={c.id} change={c} threadId={threadId} endpointId={endpointId} />)}
            {history.length > 0 && pending.length > 0 && (
              <div className="divider" />
            )}
            {history.length > 0 && (
              <p className="section-label text-center text-slate-400 py-1">History</p>
            )}
            {history.map(c => <ChangeCard key={c.id} change={c} threadId={threadId} endpointId={endpointId} />)}
          </>
        )}
      </div>
    </div>
  )
}
