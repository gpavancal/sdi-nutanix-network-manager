import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Sparkles, Shield, Code2, Info, CheckCircle,
  AlertTriangle, XCircle, Loader2, Clock, ChevronDown, ChevronRight,
} from 'lucide-react'
import { clsx } from 'clsx'
import { relativeTime } from '../../utils/time'
import { threadsApi } from '../../api/client'
import { SkeletonLog } from '../ui/Skeleton'
import type { LogEntry } from '../../types'

interface Props {
  threadId: string
}

const agentConfig: Record<string, { label: string; icon: React.ReactNode; bg: string; text: string }> = {
  chatbot:    { label: 'SDI Agent',  icon: <Sparkles size={10} />, bg: 'bg-blue-100', text: 'text-blue-700'   },
  supervisor: { label: 'Supervisor', icon: <Shield size={10} />, bg: 'bg-violet-100', text: 'text-violet-700' },
  iac:        { label: 'IAC Agent',  icon: <Code2 size={10} />,  bg: 'bg-amber-100',  text: 'text-amber-700'  },
  system:     { label: 'System',     icon: <Info size={10} />,   bg: 'bg-slate-100',  text: 'text-slate-600'  },
}

const statusConfig: Record<string, { dotColor: string; borderColor: string }> = {
  info:    { dotColor: 'bg-blue-400',    borderColor: 'border-blue-300'    },
  success: { dotColor: 'bg-emerald-500', borderColor: 'border-emerald-400' },
  warning: { dotColor: 'bg-amber-400',   borderColor: 'border-amber-400'   },
  error:   { dotColor: 'bg-red-500',     borderColor: 'border-red-400'     },
  pending: { dotColor: 'bg-slate-300 animate-pulse', borderColor: 'border-slate-300' },
}

/** Render content that may contain ```hcl code blocks */
function ContentRenderer({ text }: { text: string }) {
  const codeBlockRe = /```[\w]*\n?([\s\S]*?)```/g
  const parts: React.ReactNode[] = []
  let last = 0
  let match: RegExpExecArray | null

  while ((match = codeBlockRe.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(
        <span key={`t-${last}`} className="whitespace-pre-wrap">
          {text.slice(last, match.index)}
        </span>
      )
    }
    parts.push(
      <pre
        key={`c-${match.index}`}
        className="mt-1.5 mb-1 bg-slate-900 text-emerald-300 text-[10px] font-mono rounded-lg p-2.5 overflow-x-auto leading-relaxed"
      >
        {match[1].trim()}
      </pre>
    )
    last = match.index + match[0].length
  }
  if (last < text.length) {
    parts.push(
      <span key={`t-${last}`} className="whitespace-pre-wrap">
        {text.slice(last)}
      </span>
    )
  }
  return <>{parts}</>
}

const PREVIEW_CHARS = 120

function LogRow({ entry, isLast, index }: { entry: LogEntry; isLast: boolean; index: number }) {
  const [expanded, setExpanded] = useState(false)
  const agent  = agentConfig[entry.agent]  || agentConfig.system
  const status = statusConfig[entry.status] || statusConfig.info

  const hasDetail = entry.content.length > PREVIEW_CHARS || entry.content.includes('```')
  const preview   = hasDetail && !expanded
    ? entry.content.slice(0, PREVIEW_CHARS).trimEnd() + '…'
    : entry.content

  return (
    <div
      className="relative flex gap-3 px-3 py-3 log-entry"
      style={{ animationDelay: `${Math.min(index * 40, 400)}ms` }}
    >
      {/* Vertical connector line */}
      {!isLast && (
        <div className="absolute left-[21px] top-8 bottom-0 w-px bg-gradient-to-b from-slate-200 to-transparent" />
      )}

      {/* Status ring */}
      <div className={clsx(
        'w-4 h-4 rounded-full flex items-center justify-center shrink-0 mt-0.5 z-10 bg-white border-2',
        status.borderColor
      )}>
        <div className={clsx('w-1.5 h-1.5 rounded-full', status.dotColor)} />
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0 pb-1">
        <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
          {/* Agent badge */}
          <span className={clsx(
            'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[9px] font-bold uppercase tracking-wide',
            agent.bg, agent.text
          )}>
            {agent.icon}
            {agent.label}
          </span>
          <span className="text-xs font-semibold text-slate-700 truncate flex-1">{entry.step}</span>
        </div>

        {/* Body — expandable */}
        <div className="text-xs text-slate-500 leading-relaxed">
          {expanded
            ? <ContentRenderer text={entry.content} />
            : <span className="whitespace-pre-wrap">{preview}</span>
          }
        </div>

        {/* Expand / collapse toggle */}
        {hasDetail && (
          <button
            onClick={() => setExpanded(e => !e)}
            className="mt-1 flex items-center gap-0.5 text-[10px] text-primary-500 hover:text-primary-700 font-semibold transition-colors"
          >
            {expanded
              ? <><ChevronDown size={10} /> Hide details</>
              : <><ChevronRight size={10} /> Show details</>
            }
          </button>
        )}

        <span className="text-[10px] text-slate-400 mt-0.5 block">
          {relativeTime(entry.created_at)}
        </span>
      </div>
    </div>
  )
}

export default function LogSection({ threadId }: Props) {
  const { data: logs = [], isLoading } = useQuery({
    queryKey: ['logs', threadId],
    queryFn: () => threadsApi.getLogs(threadId),
    refetchInterval: 2000,
    staleTime: 1000,
  })

  return (
    <div className="flex flex-col h-full bg-white">
      {/* Header */}
      <div className="px-3 py-2.5 border-b border-slate-100 flex items-center gap-2 bg-slate-50/80">
        <div className="w-5 h-5 rounded-lg bg-slate-100 flex items-center justify-center">
          <Clock size={11} className="text-slate-500" />
        </div>
        <span className="text-xs font-bold text-slate-600">Activity Log</span>
        {logs.length > 0 && (
          <>
            <span className="ml-auto badge bg-slate-100 text-slate-500 text-[10px]">{logs.length}</span>
            <span className="text-[9px] text-slate-400 font-medium">latest first</span>
          </>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="py-2">
            {[0, 1, 2, 3].map(i => <SkeletonLog key={i} />)}
          </div>
        ) : logs.length === 0 ? (
          <div className="text-center py-10">
            <div className="w-10 h-10 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto mb-2">
              <Clock size={16} className="text-slate-300" />
            </div>
            <p className="text-xs text-slate-400">No activity yet</p>
          </div>
        ) : (
          <div className="py-2">
            {logs.map((entry, i) => (
              <LogRow
                key={entry.id}
                entry={entry}
                isLast={i === logs.length - 1}
                index={i}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
