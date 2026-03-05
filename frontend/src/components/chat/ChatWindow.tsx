import { useEffect, useRef, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Sparkles, MessageCircle } from 'lucide-react'
import { chatApi, threadsApi } from '../../api/client'
import ChatMessage from './ChatMessage'
import ChatInput from './ChatInput'
import type { Thread, Message } from '../../types'

interface Props {
  thread: Thread
}

/** Three bouncing dots shown while SDI Agent is processing */
function TypingIndicator() {
  return (
    <div className="flex gap-3 px-4 py-2 msg-enter-left">
      <div
        className="w-8 h-8 rounded-2xl flex items-center justify-center shrink-0 mt-0.5"
        style={{ background: 'linear-gradient(135deg, #2563eb, #1d4ed8)', boxShadow: '0 2px 8px rgba(37,99,235,0.3)', flexShrink: 0 }}
      >
        <Sparkles size={14} className="text-white" />
      </div>
      <div className="bg-white border border-slate-200/80 rounded-2xl rounded-tl-sm px-4 py-3.5 shadow-[0_1px_4px_0_rgb(0,0,0,0.06)]">
        <div className="flex items-center gap-1.5 h-[18px]">
          <span className="typing-dot" style={{ animationDelay: '0ms' }} />
          <span className="typing-dot" style={{ animationDelay: '160ms' }} />
          <span className="typing-dot" style={{ animationDelay: '320ms' }} />
        </div>
      </div>
    </div>
  )
}

export default function ChatWindow({ thread }: Props) {
  const qc = useQueryClient()
  const bottomRef = useRef<HTMLDivElement>(null)
  const [sending, setSending] = useState(false)

  const { data: messages = [] } = useQuery({
    queryKey: ['messages', thread.id],
    queryFn: () => threadsApi.getMessages(thread.id),
    refetchInterval: 2000,
    staleTime: 1000,
  })

  const sendMutation = useMutation({
    mutationFn: (message: string) => chatApi.send(thread.id, message),
    onMutate: async (message) => {
      setSending(true)
      // Cancel any in-flight message refetches so they don't overwrite the optimistic entry
      await qc.cancelQueries({ queryKey: ['messages', thread.id] })
      // Snapshot previous state for rollback on error
      const previous = qc.getQueryData<Message[]>(['messages', thread.id])
      // Optimistically add the user message immediately
      qc.setQueryData<Message[]>(['messages', thread.id], (old = []) => [
        ...old,
        {
          id: `optimistic-${Date.now()}`,
          thread_id: thread.id,
          role: 'user',
          content: message,
          message_type: 'chat',
          created_at: new Date().toISOString(),
        },
      ])
      return { previous }
    },
    onError: (_err, _message, context) => {
      // Roll back the optimistic message if the request fails
      if (context?.previous !== undefined) {
        qc.setQueryData(['messages', thread.id], context.previous)
      }
    },
    onSettled: () => setSending(false),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['messages', thread.id] })
      qc.invalidateQueries({ queryKey: ['logs', thread.id] })
      qc.invalidateQueries({ queryKey: ['changes', thread.id] })
    },
  })

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, sending])

  return (
    <div className="flex flex-col h-full">
      {/* ── SDI Agent Header ── */}
      <div className="px-4 py-3 border-b border-slate-200/80 bg-white flex items-center gap-2.5 shadow-[0_1px_3px_0_rgb(0,0,0,0.04)]">
        <div
          className="w-8 h-8 rounded-2xl flex items-center justify-center shrink-0"
          style={{ background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)', boxShadow: '0 2px 8px rgba(37,99,235,0.35)' }}
        >
          <Sparkles size={15} className="text-white" />
        </div>
        <div>
          <p className="text-sm font-bold text-slate-800 leading-tight">SDI Agent</p>
          <p className="text-[10px] text-slate-400 font-medium">AI-powered VM Management Assistant</p>
        </div>

        {/* Status indicator — changes to "Thinking…" while processing */}
        <div className={`ml-auto flex items-center gap-1.5 border rounded-full px-2.5 py-1 transition-all duration-300 ${
          sending
            ? 'bg-amber-50 border-amber-200'
            : 'bg-emerald-50 border-emerald-200'
        }`}>
          <span className={`w-1.5 h-1.5 rounded-full ${sending ? 'bg-amber-400 animate-pulse' : 'bg-emerald-500 animate-pulse'}`} />
          <span className={`text-[10px] font-semibold transition-colors ${sending ? 'text-amber-700' : 'text-emerald-700'}`}>
            {sending ? 'Thinking…' : 'Online'}
          </span>
        </div>
      </div>

      {/* ── Messages ── */}
      <div className="flex-1 overflow-y-auto py-3 bg-slate-50/50">
        {messages.length === 0 && !sending ? (
          <div className="flex flex-col items-center justify-center h-full text-center px-8 animate-fade-up">
            <div
              className="w-14 h-14 rounded-3xl flex items-center justify-center mb-4"
              style={{ background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)', boxShadow: '0 8px 24px rgba(37,99,235,0.25)' }}
            >
              <MessageCircle size={22} className="text-white" />
            </div>
            <h3 className="text-sm font-bold text-slate-700 mb-1.5">Start a Conversation</h3>
            <p className="text-xs text-slate-400 max-w-xs leading-relaxed">
              Ask SDI Agent about VM configurations, request changes, or initiate operations.
              {!thread.vm_uuid && !thread.vm_uuids?.length && ' Select a VM from the search panel first.'}
            </p>
            {(thread.vm_name || (thread.vm_uuids?.length ?? 0) > 0) && (
              <div className="mt-4 flex flex-wrap gap-2 justify-center max-w-sm">
                {(thread.vm_uuids && thread.vm_uuids.length > 1
                  ? [
                      `What are the specs of all selected VMs?`,
                      `Reboot all selected VMs`,
                      `Show network config for all VMs`,
                    ]
                  : [
                      `What is the current config of ${thread.vm_name}?`,
                      `Increase RAM to 8GB`,
                      `Show me the network configuration`,
                    ]
                ).map((prompt) => (
                  <button
                    key={prompt}
                    onClick={() => sendMutation.mutate(prompt)}
                    className="text-xs bg-white hover:bg-primary-50 text-slate-600 hover:text-primary-700 border border-slate-200 hover:border-primary-200 px-3 py-1.5 rounded-xl transition-all duration-150 shadow-sm"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            {messages.map((msg) => (
              <ChatMessage key={msg.id} message={msg} />
            ))}
            {/* SDI Agent typing indicator — appears while waiting for response */}
            {sending && <TypingIndicator />}
          </>
        )}
        <div ref={bottomRef} />
      </div>

      {/* ── Input ── */}
      <ChatInput
        onSend={(msg) => sendMutation.mutate(msg)}
        loading={sending}
      />
    </div>
  )
}
