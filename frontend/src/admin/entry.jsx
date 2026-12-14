import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import AdminApp from './AdminApp.jsx'
import ErrorBoundary from '../shared/ErrorBoundary'
import { reportWebVitals } from '../lib/webVitals'
import '../shared/brandLoading.css'
import './admin-redesign.css'

createRoot(document.getElementById('root')).render(
  <StrictMode><ErrorBoundary><AdminApp /></ErrorBoundary></StrictMode>,
)

reportWebVitals()
