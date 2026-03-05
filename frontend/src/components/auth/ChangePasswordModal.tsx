import { useState, FormEvent } from 'react'
import { Lock, Loader2, AlertCircle, CheckCircle } from 'lucide-react'
import { authApi } from '../../api/client'
import { useAuth } from '../../contexts/AuthContext'

export default function ChangePasswordModal() {
  const { refreshUser } = useAuth()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (next.length < 8) { setError('New password must be at least 8 characters'); return }
    if (next !== confirm) { setError('Passwords do not match'); return }
    setIsLoading(true)
    try {
      await authApi.changePassword(current, next)
      setSuccess(true)
      // Refresh user so must_change_password becomes false
      await refreshUser()
    } catch (err: unknown) {
      setError((err as Error).message || 'Failed to change password')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-700 p-8"
        style={{ background: 'linear-gradient(180deg, #0f172a 0%, #0b1120 100%)' }}>

        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)' }}>
            <Lock size={18} className="text-white" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Change Your Password</h2>
            <p className="text-xs text-slate-400">You must set a new password before continuing</p>
          </div>
        </div>

        {success ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <CheckCircle size={40} className="text-emerald-400" />
            <p className="text-white font-semibold">Password changed successfully!</p>
            <p className="text-slate-400 text-sm">You can now use your new password.</p>
          </div>
        ) : (
          <>
            {error && (
              <div className="flex items-center gap-2.5 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm mb-4">
                <AlertCircle size={15} className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="label">Current Password</label>
                <input
                  type="password"
                  value={current}
                  onChange={e => setCurrent(e.target.value)}
                  className="input w-full"
                  autoComplete="current-password"
                  required
                />
              </div>
              <div>
                <label className="label">New Password</label>
                <input
                  type="password"
                  value={next}
                  onChange={e => setNext(e.target.value)}
                  className="input w-full"
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
              </div>
              <div>
                <label className="label">Confirm New Password</label>
                <input
                  type="password"
                  value={confirm}
                  onChange={e => setConfirm(e.target.value)}
                  className="input w-full"
                  autoComplete="new-password"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={isLoading || !current || !next || !confirm}
                className="btn-primary w-full py-2.5 text-sm font-semibold flex items-center justify-center gap-2"
              >
                {isLoading ? <><Loader2 size={15} className="animate-spin" /> Changing…</> : 'Change Password'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  )
}
