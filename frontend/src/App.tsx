import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { ThemeProvider } from './contexts/ThemeContext'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import Layout from './components/layout/Layout'
import Dashboard from './pages/Dashboard'
import ThreadPage from './pages/ThreadPage'
import ConfigurationPage from './pages/ConfigurationPage'
import SchedulesPage from './pages/SchedulesPage'
import InsightsPage from './pages/InsightsPage'
import LoginPage from './pages/LoginPage'
import ChangePasswordModal from './components/auth/ChangePasswordModal'
import { Loader2 } from 'lucide-react'

function AuthRoute({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth()
  const location = useLocation()

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950">
        <Loader2 size={24} className="animate-spin text-slate-500" />
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />
  }

  return (
    <>
      {user.must_change_password && <ChangePasswordModal />}
      {children}
    </>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={
            <AuthRoute>
              <Layout />
            </AuthRoute>
          }>
            <Route index element={<Dashboard />} />
            <Route path="thread/:id" element={<ThreadPage />} />
            <Route path="config" element={<ConfigurationPage />} />
            <Route path="schedules" element={<SchedulesPage />} />
            <Route path="insights" element={<InsightsPage />} />
          </Route>
        </Routes>
      </AuthProvider>
    </ThemeProvider>
  )
}
