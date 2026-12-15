import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ErrorBoundary from './shared/ErrorBoundary'
import { reportWebVitals } from './lib/webVitals'
import './login.css'
import logo from './viber_image_2026-12-01_13-03-53-342.webp'
import buildingImage from './simbulan-building-enhanced.webp'
import { getAppAccountStatus, getUserAppRole } from './lib/appRole'
import { isSupabaseConfigured, supabase } from './lib/supabase'

const SESSION_KEY = 'rgSimbulanSecretarySession'

function getDashboardPath(role) {
  if (role === 'staff') return '/src/staff/index.html'
  if (role === 'admin') return '/src/admin/index.html'
  if (role === 'secretary') return '/src/secretary/index.html'
  return '/'
}

function App() {
  const [isPasswordVisible, setIsPasswordVisible] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loginMessage, setLoginMessage] = useState('')
  const [messageType, setMessageType] = useState('error')
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [failedAttempts, setFailedAttempts] = useState(0)

  useEffect(() => {
    let active = true
    const clearStoredSession = () => {
      sessionStorage.removeItem(SESSION_KEY)
      sessionStorage.removeItem('rgSimbulanUserRole')
    }

    const restoreSession = async () => {
      if (sessionStorage.getItem(SESSION_KEY) !== 'active') return

      if (!isSupabaseConfigured) {
        const role = sessionStorage.getItem('rgSimbulanUserRole')
        if (['admin', 'secretary', 'staff'].includes(role)) {
          window.location.replace(getDashboardPath(role))
        } else {
          clearStoredSession()
        }
        return
      }

      const { data: { user }, error } = await supabase.auth.getUser()
      if (!active) return
      if (error || !user) {
        clearStoredSession()
        return
      }

      const role = getUserAppRole(user)
      if (!role) {
        clearStoredSession()
        await supabase.auth.signOut()
        setMessageType('error')
        setLoginMessage('This account has no assigned app role. Ask an administrator to assign access.')
        return
      }
      const account = await getAppAccountStatus(supabase, user)
      if (!account.isActive) {
        clearStoredSession()
        await supabase.auth.signOut()
        setMessageType('error')
        setLoginMessage(account.status === 'resigned' ? 'This account has resigned and cannot sign in.' : 'This account is inactive. Ask an administrator to activate it.')
        return
      }

      sessionStorage.setItem(SESSION_KEY, 'active')
      sessionStorage.setItem('rgSimbulanUserRole', account.role)
      window.location.replace(getDashboardPath(account.role))
    }

    restoreSession().catch((error) => {
      if (!active) return
      console.error('Unable to restore the Supabase session:', error)
      clearStoredSession()
      setMessageType('error')
      setLoginMessage('Unable to verify your account. Please sign in again.')
    })

    return () => { active = false }
  }, [])

  async function fetchAttempts(email) {
    if (!isSupabaseConfigured || !email.trim()) return
    try {
      const { data } = await supabase.functions.invoke('account-login', {
        method: 'GET',
        headers: { 'x-email': email.trim().toLowerCase() },
      })
      // GET is not supported via invoke; use fetch directly
      const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/account-login?email=${encodeURIComponent(email.trim().toLowerCase())}`
      const res = await fetch(url, { headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}` } })
      if (res.ok) {
        const result = await res.json()
        setFailedAttempts(Number(result.failedAttempts || 0))
      }
    } catch { /* ignore — dots just stay at 0 */ }
  }

  async function handleLogin(event) {
    event.preventDefault()
    if (isLoading) return
    setIsLoading(true)

    if (isSupabaseConfigured) {
      setLoginMessage('Signing in…')
      setMessageType('info')
      try {
        const { data: loginResult, error } = await supabase.functions.invoke('account-login', {
          body: { email: username.trim(), password },
        })
        if (error || !loginResult?.success || !loginResult?.session) {
          let loginError = loginResult?.error || ''
          if (!loginError && error && typeof error === 'object' && 'context' in error && error.context instanceof Response) {
            const response = await error.context.clone().json().catch(() => null)
            loginError = typeof response?.error === 'string' ? response.error : ''
          }
          if (loginResult?.failedAttempts !== undefined) setFailedAttempts(Number(loginResult.failedAttempts))
          setIsLoggedIn(false)
          setMessageType('error')
          setLoginMessage(loginError || 'Invalid email or password.')
          setIsLoading(false)
          return
        }
        const { data, error: sessionError } = await supabase.auth.setSession(loginResult.session)
        if (sessionError || !data.user) throw sessionError || new Error('Unable to start your session.')
        const role = getUserAppRole(data.user)
        if (!role) {
          sessionStorage.removeItem(SESSION_KEY)
          sessionStorage.removeItem('rgSimbulanUserRole')
          await supabase.auth.signOut()
          setIsLoggedIn(false)
          setMessageType('error')
          setLoginMessage('This account has no assigned app role. Ask an administrator to assign access.')
          setIsLoading(false)
          return
        }
        const account = await getAppAccountStatus(supabase, data.user)
        if (!account.isActive) {
          sessionStorage.removeItem(SESSION_KEY)
          sessionStorage.removeItem('rgSimbulanUserRole')
          await supabase.auth.signOut()
          setIsLoggedIn(false)
          setMessageType('error')
          setLoginMessage(account.status === 'resigned' ? 'This account has resigned and cannot sign in.' : 'This account is inactive. Ask an administrator to activate it.')
          setIsLoading(false)
          return
        }
        sessionStorage.setItem(SESSION_KEY, 'active')
        sessionStorage.setItem('rgSimbulanUserRole', account.role)
        sessionStorage.removeItem('rgSimbulanAdminPage')
        sessionStorage.removeItem('rgSimbulanSecretaryPage')
        sessionStorage.removeItem('rgSimbulanStaffPage')
        setIsLoggedIn(true)
        setMessageType('success')
        setFailedAttempts(0)
        setLoginMessage(account.role === 'staff' ? 'Welcome. Opening your staff workspace...' : 'Welcome. Opening Job Orders...')
        window.setTimeout(() => { window.location.href = getDashboardPath(account.role) }, 600)
      } catch (error) {
        setIsLoggedIn(false)
        setMessageType('error')
        setLoginMessage(error instanceof Error ? error.message : 'Unable to connect to Supabase.')
        setIsLoading(false)
      }
      return
    }

    const role = username === 'admin' && password === 'admin123'
      ? 'admin'
      : username === 'secretary' && password === 'secretary123'
        ? 'secretary'
        : ''

    if (role) {
      sessionStorage.setItem(SESSION_KEY, 'active')
      sessionStorage.setItem('rgSimbulanUserRole', role)
      setIsLoggedIn(true)
      setMessageType('success')
      setLoginMessage(`Welcome, ${role === 'admin' ? 'Administrator' : 'Secretary'}. Opening Job Orders...`)
      window.setTimeout(() => {
        window.location.href = '/src/secretary/index.html'
      }, 600)
      return
    }

    setIsLoggedIn(false)
    setMessageType('error')
    setLoginMessage('Incorrect username or password.')
    setIsLoading(false)
  }

  return (
    <main className="login-page">
      <section className="image-panel" aria-label="Welcome imagery">
        <img className="building-image" src={buildingImage} alt="Simbulan Industries building" />
      </section>

      <section className="image-copy" aria-labelledby="welcome-heading">
        <h1 id="welcome-heading">Welcome back.</h1>
        <p className="welcome-subtitle">Designing, building, and manufacturing quality furniture &amp; comfortable living spaces since 1976.</p>
      </section>
      <img className="corner-logo" src={logo} alt="Simbulan Industries Philippines, Inc." />

      <section className="form-panel" aria-labelledby="login-heading">
        <form className="login-form" onSubmit={handleLogin}>
          <div className="form-heading">
            <h2 id="login-heading">Login</h2>
            <p>Enter your details to access your account.</p>
          </div>

          <label htmlFor="username">{isSupabaseConfigured ? 'Email' : 'Username'}</label>
          <input id="username" name="username" type={isSupabaseConfigured ? 'email' : 'text'} autoComplete="username" placeholder={isSupabaseConfigured ? 'Enter your email address' : 'Enter your username'} value={username} onChange={(event) => setUsername(event.target.value)} onBlur={(event) => fetchAttempts(event.target.value)} required disabled={isLoading} />

          <div className="password-label">
            <label htmlFor="password">Password</label>
          </div>
          <div className="password-input">
            <input id="password" name="password" type={isPasswordVisible ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" value={password} onChange={(event) => setPassword(event.target.value)} required disabled={isLoading} />
            <button className="visibility-toggle" type="button" aria-label={isPasswordVisible ? 'Hide password' : 'Show password'} aria-pressed={isPasswordVisible} onClick={() => setIsPasswordVisible((visible) => !visible)} disabled={isLoading}>
              {isPasswordVisible ? (
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18M10.6 10.7a2 2 0 0 0 2.7 2.7M9.9 5.1A10.8 10.8 0 0 1 12 4.9c5.2 0 8.7 4.4 9.7 6.1a2 2 0 0 1 0 2c-.4.7-1.2 1.8-2.3 2.8M6.6 6.6C4.1 8.2 2.7 10.7 2.3 11.4a2 2 0 0 0 0 2C3.3 15 6.8 19.1 12 19.1c1.3 0 2.4-.2 3.4-.6" /></svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.3 12.4a2 2 0 0 1 0-.8C3.3 10 6.8 4.9 12 4.9s8.7 5.1 9.7 6.7a2 2 0 0 1 0 .8c-1 1.6-4.5 6.7-9.7 6.7S3.3 14 2.3 12.4Z" /><circle cx="12" cy="12" r="3" /></svg>
              )}
            </button>
          </div>

          {loginMessage && <p className={`login-message ${isLoggedIn || messageType === 'success' ? 'success' : messageType === 'info' ? 'info' : 'error'}`} role="status">{loginMessage}</p>}
          {isSupabaseConfigured && (
            <div className="login-attempts" aria-label={`${failedAttempts} of 5 login attempts used`}>
              <span className="login-attempts-label">Login attempts</span>
              <span className="login-attempts-dots" role="img" aria-hidden="true">
                {[1, 2, 3, 4, 5].map((dot) => (
                  <i key={dot} className={`attempt-dot ${dot <= failedAttempts ? 'attempt-dot--used' : ''} ${failedAttempts >= 5 && dot <= 5 ? 'attempt-dot--locked' : ''}`} />
                ))}
              </span>
            </div>
          )}
          <button className={`login-button${isLoading ? ' login-button--loading' : ''}`} type="submit" disabled={isLoading} aria-busy={isLoading}>
            {isLoading ? (
              <span className="login-spinner" aria-hidden="true" />
            ) : 'Login'}
          </button>
        </form>
      </section>
    </main>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode><ErrorBoundary><App /></ErrorBoundary></StrictMode>,
)

reportWebVitals()
