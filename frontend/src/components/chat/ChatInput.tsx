import { useState, useRef, KeyboardEvent } from 'react'
import { Send, Loader2, ShieldCheck } from 'lucide-react'
import { useIsOperator } from '../../contexts/AuthContext'

interface Props {
  onSend: (message: string) => void
  loading: boolean
  disabled?: boolean
}

export default function ChatInput({ onSend, loading, disabled }: Props) {
  const isOperator = useIsOperator()
  const [value, setValue] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const handleSend = () => {
    const trimmed = value.trim()
    if (!trimmed || loading) return
    onSend(trimmed)
    setValue('')
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const handleInput = () => {
    const el = textareaRef.current
    if (el) {
      el.style.height = 'auto'
      el.style.height = Math.min(el.scrollHeight, 120) + 'px'
    }
  }

  if (!isOperator) {
    return (
      <div className="border-t border-slate-200/80 bg-white px-4 pt-3 pb-3.5">
        <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
          <ShieldCheck size={13} className="inline mr-1.5 mb-0.5" />
          Read-only access — Operator or Admin role required to send messages
        </div>
      </div>
    )
  }

  return (
    <div className="border-t border-slate-200/80 bg-white px-4 pt-3 pb-3.5">
      {disabled && (
        <div className="mb-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-700 font-medium">
          Select a VM from the search panel to enable VM-specific operations.
        </div>
      )}

      {/* Input box */}
      <div className="flex items-end gap-2 bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-2.5 focus-within:border-primary-400 focus-within:ring-2 focus-within:ring-primary-400/20 transition-all duration-150">
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onInput={handleInput}
          onKeyDown={handleKeyDown}
          placeholder="Ask SDI Agent about your VMs…  (Shift+Enter for new line)"
          rows={1}
          className="flex-1 bg-transparent text-sm text-slate-800 placeholder-slate-400 resize-none outline-none leading-relaxed"
          style={{ maxHeight: '120px' }}
        />
        <button
          onClick={handleSend}
          disabled={!value.trim() || loading}
          className="shrink-0 w-8 h-8 rounded-xl flex items-center justify-center text-white transition-all duration-150 mb-0.5 disabled:opacity-40 disabled:cursor-not-allowed active:scale-95"
          style={{ background: !value.trim() || loading ? '#cbd5e1' : 'linear-gradient(135deg, #2563eb, #1d4ed8)' }}
        >
          {loading ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
        </button>
      </div>

      {/* Footer note */}
      <div className="flex items-center gap-1.5 mt-2 px-1">
        <ShieldCheck size={10} className="text-slate-300" />
        <p className="text-[10px] text-slate-400">
          AI-powered · Changes require approval before applying
        </p>
      </div>
    </div>
  )
}
