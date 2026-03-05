import { Link, useNavigate, useLocation } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  MessageCircle, Plus, Settings, Trash2, Server,
  Loader2, LayoutDashboard, Sparkles, Clock, Lightbulb, Pencil, Check, X, LogOut,
} from 'lucide-react'
import { clsx } from 'clsx'
import { useState, useRef, useEffect } from 'react'
import { threadsApi, insightsApi } from '../../api/client'
import { relativeTime } from '../../utils/time'
import ThemeToggle from '../ThemeToggle'
import { useAuth } from '../../contexts/AuthContext'

const ROLE_COLORS: Record<string, string> = {
  admin: 'bg-blue-500/20 text-blue-300',
  operator: 'bg-emerald-500/20 text-emerald-300',
  viewer: 'bg-slate-500/20 text-slate-400',
}

export default function Sidebar() {
  const navigate = useNavigate()
  const location = useLocation()
  const qc = useQueryClient()
  const { user, logout } = useAuth()
  const [deleting, setDeleting] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const renameInputRef = useRef<HTMLInputElement>(null)

  const { data: threads = [], isLoading } = useQuery({
    queryKey: ['threads'],
    queryFn: threadsApi.list,
    staleTime: 10_000,
    refetchInterval: 10_000,
  })

  const { data: insightCount } = useQuery({
    queryKey: ['insights-count'],
    queryFn: insightsApi.count,
    refetchInterval: 60_000,
  })

  const createMutation = useMutation({
    mutationFn: () => threadsApi.create({ title: 'New Thread' }),
    onSuccess: (thread) => {
      qc.invalidateQueries({ queryKey: ['threads'] })
      navigate(`/thread/${thread.id}`)
      // Auto-open rename for new threads
      setRenamingId(thread.id)
      setRenameValue('New Thread')
    },
    onError: (err: Error) => {
      alert(`Failed to create thread: ${err.message || 'Unknown error'}`)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => threadsApi.delete(id),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['threads'] })
      if (location.pathname.includes(id)) navigate('/')
      setDeleting(null)
    },
  })

  const renameMutation = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      threadsApi.update(id, { title }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['threads'] })
      setRenamingId(null)
    },
  })

  // Focus rename input when it appears
  useEffect(() => {
    if (renamingId && renameInputRef.current) {
      renameInputRef.current.focus()
      renameInputRef.current.select()
    }
  }, [renamingId])

  const startRename = (e: React.MouseEvent, id: string, currentTitle: string) => {
    e.stopPropagation()
    e.preventDefault()
    setRenamingId(id)
    setRenameValue(currentTitle)
  }

  const commitRename = () => {
    if (!renamingId) return
    const trimmed = renameValue.trim()
    if (trimmed && trimmed !== threads.find(t => t.id === renamingId)?.title) {
      renameMutation.mutate({ id: renamingId, title: trimmed })
    } else {
      setRenamingId(null)
    }
  }

  const cancelRename = () => {
    setRenamingId(null)
  }

  return (
    <aside
      className="flex flex-col w-64 shrink-0 h-full text-white"
      style={{ background: 'linear-gradient(180deg, #0f172a 0%, #162035 100%)' }}
    >
      {/* ── Logo ── */}
      <div className="px-5 py-5" style={{ borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
        <div className="flex items-center gap-3">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)', boxShadow: '0 4px 12px rgba(37,99,235,0.4)' }}
          >
            <Server size={16} className="text-white" />
          </div>
          <div>
            <p className="text-sm font-bold tracking-tight text-white leading-none">SDI Nutanix</p>
            <p className="text-[10px] text-slate-400 mt-0.5 font-medium tracking-wide">VM Manager</p>
          </div>
        </div>
      </div>

      {/* ── Nav ── */}
      <nav className="px-3 pt-4 space-y-0.5">
        <SidebarLink to="/" icon={<LayoutDashboard size={15} />} label="Dashboard" />
        <SidebarLink to="/insights" icon={<Lightbulb size={15} />} label="Insights" badge={insightCount?.total} />
        <SidebarLink to="/schedules" icon={<Clock size={15} />} label="Schedules" />
        <SidebarLink to="/config" icon={<Settings size={15} />} label="Configuration" />
      </nav>

      {/* ── Divider ── */}
      <div className="mx-4 my-3 h-px" style={{ background: 'rgba(255,255,255,0.07)' }} />

      {/* ── Threads ── */}
      <div className="px-3 flex-1 min-h-0 flex flex-col">
        <div className="flex items-center justify-between px-2 mb-2">
          <span className="section-label text-slate-500">Threads</span>
          <button
            onClick={() => createMutation.mutate()}
            disabled={createMutation.isPending}
            className="w-6 h-6 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-all"
            title="New thread"
          >
            {createMutation.isPending ? <Loader2 size={12} className="animate-spin" /> : <Plus size={13} />}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-0.5">
          {isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 size={14} className="animate-spin text-slate-600" />
            </div>
          ) : threads.length === 0 ? (
            <div className="text-center py-8 px-3">
              <div className="w-10 h-10 rounded-2xl flex items-center justify-center mx-auto mb-2" style={{ background: 'rgba(255,255,255,0.05)' }}>
                <MessageCircle size={16} className="text-slate-500" />
              </div>
              <p className="text-xs text-slate-500 mb-1">No threads yet</p>
              <button
                onClick={() => createMutation.mutate()}
                className="text-xs text-primary-400 hover:text-primary-300 font-medium transition-colors"
              >
                Create your first thread
              </button>
            </div>
          ) : (
            threads.map((thread) => {
              const isActive = location.pathname === `/thread/${thread.id}`
              const isRenaming = renamingId === thread.id
              return (
                <div
                  key={thread.id}
                  className={clsx(
                    'group relative flex items-center gap-2 rounded-xl px-2 py-2 transition-all duration-150',
                    isActive ? 'text-white' : 'text-slate-400 hover:text-white'
                  )}
                  style={isActive ? { background: 'rgba(37,99,235,0.18)' } : {}}
                  onMouseEnter={e => { if (!isActive) (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.05)' }}
                  onMouseLeave={e => { if (!isActive) (e.currentTarget as HTMLElement).style.background = '' }}
                >
                  {isActive && (
                    <div className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 bg-primary-400 rounded-full" />
                  )}
                  <div
                    className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
                    style={{ background: isActive ? 'rgba(37,99,235,0.3)' : 'rgba(255,255,255,0.05)' }}
                  >
                    {thread.vm_name
                      ? <Server size={10} className={isActive ? 'text-primary-300' : 'text-slate-500'} />
                      : <MessageCircle size={10} className={isActive ? 'text-primary-300' : 'text-slate-500'} />
                    }
                  </div>

                  {isRenaming ? (
                    /* ── Inline rename input ── */
                    <div className="flex-1 flex items-center gap-1 min-w-0">
                      <input
                        ref={renameInputRef}
                        value={renameValue}
                        onChange={e => setRenameValue(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') commitRename()
                          if (e.key === 'Escape') cancelRename()
                        }}
                        className="flex-1 min-w-0 text-xs bg-white/10 border border-white/20 rounded-lg px-2 py-0.5 text-white placeholder-slate-500 outline-none focus:border-primary-400"
                        maxLength={60}
                      />
                      <button
                        onClick={(e) => { e.stopPropagation(); commitRename() }}
                        className="shrink-0 w-5 h-5 flex items-center justify-center rounded hover:bg-emerald-500/20 text-emerald-400 transition-all"
                        title="Save"
                      >
                        <Check size={10} />
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); cancelRename() }}
                        className="shrink-0 w-5 h-5 flex items-center justify-center rounded hover:bg-red-500/20 text-red-400 transition-all"
                        title="Cancel"
                      >
                        <X size={10} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <Link to={`/thread/${thread.id}`} className="flex-1 min-w-0">
                        <p className="text-xs font-medium truncate leading-tight">{thread.title}</p>
                        <p className="text-[10px] text-slate-500 mt-0.5 truncate">
                          {thread.vm_name
                            ? <span className="text-slate-400">{thread.vm_name}</span>
                            : <span className="italic">No VM selected</span>
                          }
                          {' · '}
                          {relativeTime(thread.created_at)}
                        </p>
                      </Link>

                      {/* ── Action buttons (shown on hover) ── */}
                      <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 transition-all">
                        <button
                          onClick={(e) => startRename(e, thread.id, thread.title)}
                          className="shrink-0 w-5 h-5 flex items-center justify-center rounded-lg hover:bg-white/10 hover:text-white transition-all"
                          title="Rename thread"
                        >
                          <Pencil size={9} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            setDeleting(thread.id)
                            deleteMutation.mutate(thread.id)
                          }}
                          className="shrink-0 w-5 h-5 flex items-center justify-center rounded-lg hover:bg-red-500/20 hover:text-red-400 transition-all"
                          title="Delete thread"
                        >
                          <Trash2 size={9} />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>

      {/* ── Footer ── */}
      <div className="px-4 py-3" style={{ borderTop: '1px solid rgba(255,255,255,0.07)' }}>
        {/* User info */}
        {user && (
          <div className="flex items-center gap-2 mb-2.5">
            <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs font-bold text-white"
              style={{ background: 'rgba(37,99,235,0.3)' }}>
              {user.username[0].toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-white truncate leading-tight">{user.username}</p>
              <span className={clsx('text-[9px] font-semibold px-1.5 py-0.5 rounded-full', ROLE_COLORS[user.role])}>
                {user.role}
              </span>
            </div>
            <button
              onClick={logout}
              className="shrink-0 w-6 h-6 flex items-center justify-center rounded-lg hover:bg-red-500/20 hover:text-red-400 text-slate-500 transition-all"
              title="Sign out"
            >
              <LogOut size={12} />
            </button>
          </div>
        )}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Sparkles size={11} className="text-slate-600" />
            <p className="text-[10px] text-slate-600 font-medium">SDI Agent · v1.0</p>
          </div>
          <ThemeToggle />
        </div>
      </div>
    </aside>
  )
}

function SidebarLink({ to, icon, label, badge }: { to: string; icon: React.ReactNode; label: string; badge?: number }) {
  const location = useLocation()
  const isActive = location.pathname === to

  return (
    <Link
      to={to}
      className={clsx(
        'flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm font-medium transition-all duration-150',
        isActive ? 'text-white' : 'text-slate-400 hover:text-slate-200'
      )}
      style={isActive ? { background: 'rgba(37,99,235,0.18)' } : {}}
    >
      <span className={clsx('w-5 h-5 flex items-center justify-center', isActive ? 'text-primary-400' : '')}>
        {icon}
      </span>
      <span className="flex-1">{label}</span>
      {badge != null && badge > 0 && (
        <span className="text-[9px] font-bold bg-amber-500 text-white rounded-full px-1.5 py-0.5 min-w-[18px] text-center leading-none">
          {badge}
        </span>
      )}
    </Link>
  )
}
