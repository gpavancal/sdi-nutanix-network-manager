import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { clsx } from 'clsx'
import { Sparkles, User } from 'lucide-react'
import { relativeTime } from '../../utils/time'
import type { Message } from '../../types'

interface Props {
  message: Message
}

export default function ChatMessage({ message }: Props) {
  const isUser   = message.role === 'user'
  const isStatus = message.message_type === 'status'

  if (isStatus) {
    const isError   = message.content.startsWith('❌')
    const isSuccess = message.content.startsWith('✅')
    const isWarning = message.content.startsWith('🚫') || message.content.startsWith('⛔')

    return (
      <div className={clsx(
        'mx-4 my-2 p-3.5 rounded-2xl border text-sm shadow-sm msg-enter-left',
        isError   ? 'bg-red-50     border-red-200/80     text-red-800'    :
        isWarning ? 'bg-orange-50  border-orange-200/80  text-orange-800' :
        isSuccess ? 'bg-emerald-50 border-emerald-200/80 text-emerald-800' :
                    'bg-blue-50    border-blue-200/80    text-blue-800'
      )}>
        <div className="prose-chat">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
        </div>
      </div>
    )
  }

  return (
    /* Slide in from the appropriate side — React won't re-mount existing
       nodes on refetch (same key), so the animation only plays once per message */
    <div className={clsx(
      'flex gap-3 px-4 py-2',
      isUser ? 'flex-row-reverse msg-enter-right' : 'msg-enter-left'
    )}>
      {/* Avatar */}
      <div
        className="w-8 h-8 rounded-2xl flex items-center justify-center shrink-0 mt-0.5"
        style={isUser
          ? { background: 'linear-gradient(135deg, #2563eb, #1d4ed8)', boxShadow: '0 2px 8px rgba(37,99,235,0.35)' }
          : { background: 'linear-gradient(135deg, #2563eb, #1d4ed8)', boxShadow: '0 2px 8px rgba(37,99,235,0.3)' }
        }
      >
        {isUser ? <User size={14} className="text-white" /> : <Sparkles size={14} className="text-white" />}
      </div>

      {/* Bubble */}
      <div className={clsx('max-w-[80%] min-w-0 flex flex-col gap-1', isUser ? 'items-end' : 'items-start')}>
        <div
          className={clsx(
            'px-4 py-3 text-sm leading-relaxed',
            isUser
              ? 'text-white rounded-2xl rounded-tr-sm'
              : 'bg-white border border-slate-200/80 text-slate-800 rounded-2xl rounded-tl-sm shadow-[0_1px_4px_0_rgb(0,0,0,0.06)]'
          )}
          style={isUser ? { background: 'linear-gradient(135deg, #2563eb, #1d4ed8)' } : {}}
        >
          {isUser ? (
            <p className="whitespace-pre-wrap">{message.content}</p>
          ) : (
            <div className="prose-chat">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown>
            </div>
          )}
        </div>
        <span className="text-[10px] text-slate-400 px-1 font-medium">
          {relativeTime(message.created_at)}
        </span>
      </div>
    </div>
  )
}
