import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './login.css'
import logo from './viber_image_2026-12-01_13-03-53-342.png'
import buildingImage from './simbulan-building-enhanced.png'
import { isSupabaseConfigured, supabase } from './lib/supabase'

const SESSION_KEY = 'rgSimbulanSecretarySession'

function App() {
  const [isPasswordVisible, setIsPasswordVisible] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loginMessage, setLoginMessage] = useState('')
  const [messageType, setMessageType] = useState('error')
  const [isLoggedIn, setIsLoggedIn] = useState(false)

  useEffect(() => {
    if (sessionStorage.getItem(SESSION_KEY) === 'active') {
      window.location.replace('/src/secretary/index.html')
    }
  }, [])

  async function handleLogin(event) {
    event.preventDefault()

    if (isSupabaseConfigured) {
      setLoginMessage('Signing in…')
      setMessageType('info')
      try {
        const { data, error } = await supabase.auth.signInWithPassword({ email: username.trim(), password })
        if (error || !data.user) {
          setIsLoggedIn(false)
          setMessageType('error')
          setLoginMessage(error?.message === 'Invalid login credentials'
            ? 'Invalid email or password. Confirm the email and that this account belongs to the configured Supabase project.'
            : error?.message || 'Unable to sign in.')
          return
        }
        const role = data.user.app_metadata?.role || data.user.user_metadata?.role || 'secretary'
        sessionStorage.setItem(SESSION_KEY, 'active')
        sessionStorage.setItem('rgSimbulanUserRole', role)
        setIsLoggedIn(true)
        setMessageType('success')
        setLoginMessage('Welcome. Opening Job Orders...')
        window.setTimeout(() => { window.location.href = '/src/secretary/index.html' }, 600)
      } catch (error) {
        setIsLoggedIn(false)
        setMessageType('error')
        setLoginMessage(error instanceof Error ? error.message : 'Unable to connect to Supabase.')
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
          <input id="username" name="username" type={isSupabaseConfigured ? 'email' : 'text'} autoComplete="username" placeholder={isSupabaseConfigured ? 'Enter your email address' : 'Enter your username'} value={username} onChange={(event) => setUsername(event.target.value)} required />

          <div className="password-label">
            <label htmlFor="password">Password</label>
          </div>
          <div className="password-input">
            <input id="password" name="password" type={isPasswordVisible ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" value={password} onChange={(event) => setPassword(event.target.value)} required />
            <button className="visibility-toggle" type="button" aria-label={isPasswordVisible ? 'Hide password' : 'Show password'} aria-pressed={isPasswordVisible} onClick={() => setIsPasswordVisible((visible) => !visible)}>
              {isPasswordVisible ? (
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18M10.6 10.7a2 2 0 0 0 2.7 2.7M9.9 5.1A10.8 10.8 0 0 1 12 4.9c5.2 0 8.7 4.4 9.7 6.1a2 2 0 0 1 0 2c-.4.7-1.2 1.8-2.3 2.8M6.6 6.6C4.1 8.2 2.7 10.7 2.3 11.4a2 2 0 0 0 0 2C3.3 15 6.8 19.1 12 19.1c1.3 0 2.4-.2 3.4-.6" /></svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.3 12.4a2 2 0 0 1 0-.8C3.3 10 6.8 4.9 12 4.9s8.7 5.1 9.7 6.7a2 2 0 0 1 0 .8c-1 1.6-4.5 6.7-9.7 6.7S3.3 14 2.3 12.4Z" /><circle cx="12" cy="12" r="3" /></svg>
              )}
            </button>
          </div>

          {loginMessage && <p className={`login-message ${isLoggedIn || messageType === 'success' ? 'success' : messageType === 'info' ? 'info' : 'error'}`} role="status">{loginMessage}</p>}
          <button className="login-button" type="submit">Login</button>
        </form>
      </section>
    </main>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode><App /></StrictMode>,
)
