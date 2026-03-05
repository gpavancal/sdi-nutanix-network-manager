import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Power, RefreshCw, Camera, PowerOff, Loader2, AlertTriangle, Server,
} from 'lucide-react'
import { chatApi } from '../../api/client'
import type { Thread } from '../../types'

interface Props {
  thread: Thread
}

interface Operation {
  id: string
  label: string
  icon: React.ReactNode
  description: string
  iconBg: string
  iconText: string
  confirmMsg: string
  needsName?: boolean
}

const OPERATIONS: Operation[] = [
  {
    id: 'reboot',
    label: 'Reboot',
    icon: <RefreshCw size={16} />,
    description: 'Graceful ACPI reboot',
    iconBg: 'bg-amber-100',
    iconText: 'text-amber-700',
    confirmMsg: 'Send ACPI reboot command to this VM?',
  },
  {
    id: 'shutdown',
    label: 'Shutdown',
    icon: <PowerOff size={16} />,
    description: 'Graceful ACPI shutdown',
    iconBg: 'bg-red-100',
    iconText: 'text-red-700',
    confirmMsg: 'Send ACPI shutdown command to this VM?',
  },
  {
    id: 'power_on',
    label: 'Power On',
    icon: <Power size={16} />,
    description: 'Power on the VM',
    iconBg: 'bg-emerald-100',
    iconText: 'text-emerald-700',
    confirmMsg: 'Power on this VM?',
  },
  {
    id: 'snapshot',
    label: 'Snapshot',
    icon: <Camera size={16} />,
    description: 'Create VM snapshot',
    iconBg: 'bg-blue-100',
    iconText: 'text-blue-700',
    confirmMsg: 'Create a snapshot of this VM?',
    needsName: true,
  },
]

export default function DayTwoOps({ thread }: Props) {
  const qc = useQueryClient()
  const [pending, setPending] = useState<string | null>(null)
  const [snapshotName, setSnapshotName] = useState('')
  const [confirmOp, setConfirmOp] = useState<string | null>(null)

  const opMutation = useMutation({
    mutationFn: (op: string) =>
      chatApi.day2Op(thread.id, op, op === 'snapshot' ? (snapshotName || undefined) : undefined),
    onMutate: (op) => setPending(op),
    onSettled: () => setPending(null),
    onSuccess: () => {
      setConfirmOp(null)
      setSnapshotName('')
      qc.invalidateQueries({ queryKey: ['changes', thread.id] })
      qc.invalidateQueries({ queryKey: ['logs', thread.id] })
      qc.invalidateQueries({ queryKey: ['messages', thread.id] })
    },
  })

  if (!thread.vm_uuid) {
    return (
      <div className="flex flex-col items-center justify-center h-full px-6 text-center">
        <div className="w-12 h-12 rounded-3xl bg-slate-100 flex items-center justify-center mb-3">
          <AlertTriangle size={18} className="text-slate-300" />
        </div>
        <p className="text-sm font-semibold text-slate-500 mb-1">No VM Selected</p>
        <p className="text-xs text-slate-400 leading-relaxed">
          Select a VM from the search panel to enable day-2 operations
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full bg-white">
      {/* Header */}
      <div className="px-3 py-2.5 border-b border-slate-100 flex items-center gap-2 bg-slate-50/80">
        <div className="w-5 h-5 rounded-lg bg-blue-100 flex items-center justify-center">
          <Power size={11} className="text-blue-600" />
        </div>
        <span className="text-xs font-bold text-slate-600">Day-2 Operations</span>
      </div>

      <div className="p-3 flex-1 overflow-y-auto">
        {/* VM info banner */}
        <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-2xl px-3 py-2.5 mb-3">
          <div className="w-7 h-7 rounded-xl bg-primary-50 flex items-center justify-center shrink-0">
            <Server size={12} className="text-primary-600" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-800 truncate">{thread.vm_name}</p>
            {thread.project && (
              <p className="text-[10px] text-slate-400">{thread.project}</p>
            )}
          </div>
        </div>

        {/* Operation buttons */}
        <div className="grid grid-cols-2 gap-2 mb-3">
          {OPERATIONS.map((op) => (
            <button
              key={op.id}
              onClick={() => setConfirmOp(op.id)}
              disabled={!!pending}
              className="flex flex-col items-center gap-2 p-3 rounded-2xl border border-slate-200 bg-white hover:border-primary-200 hover:shadow-sm transition-all duration-150 disabled:opacity-50 group"
            >
              <div className={`w-9 h-9 rounded-2xl flex items-center justify-center ${op.iconBg} ${op.iconText} group-hover:scale-105 transition-transform`}>
                {pending === op.id ? <Loader2 size={14} className="animate-spin" /> : op.icon}
              </div>
              <div className="text-center">
                <p className="text-xs font-bold text-slate-700">{op.label}</p>
                <p className="text-[9px] text-slate-400 mt-0.5">{op.description}</p>
              </div>
            </button>
          ))}
        </div>

        {/* Confirm dialog */}
        {confirmOp && (() => {
          const op = OPERATIONS.find(o => o.id === confirmOp)!
          return (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl animate-fade-in">
              <div className={`w-8 h-8 rounded-xl ${op.iconBg} ${op.iconText} flex items-center justify-center mb-2`}>
                {op.icon}
              </div>
              <p className="text-xs font-bold text-slate-800 mb-1">{op.label}: {thread.vm_name}</p>
              <p className="text-[10px] text-slate-500 mb-3 leading-relaxed">
                {op.confirmMsg} A change request will be queued and requires your approval before execution.
              </p>
              {op.needsName && (
                <input
                  type="text"
                  placeholder={`Snapshot name (e.g. snap-${new Date().toISOString().split('T')[0]})`}
                  value={snapshotName}
                  onChange={(e) => setSnapshotName(e.target.value)}
                  className="input mb-2.5 text-xs"
                />
              )}
              <div className="flex gap-2">
                <button
                  onClick={() => opMutation.mutate(confirmOp)}
                  disabled={!!pending}
                  className="flex-1 py-2 text-xs font-bold text-white rounded-xl transition-all active:scale-95 disabled:opacity-50"
                  style={{ background: 'linear-gradient(135deg, #2563eb, #1d4ed8)' }}
                >
                  {pending ? 'Queuing…' : 'Confirm & Queue'}
                </button>
                <button
                  onClick={() => { setConfirmOp(null); setSnapshotName('') }}
                  className="flex-1 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-all active:scale-95"
                >
                  Cancel
                </button>
              </div>
            </div>
          )
        })()}
      </div>
    </div>
  )
}
