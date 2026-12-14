import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Dashboard from './Dashboard.jsx'
import ErrorBoundary from '../shared/ErrorBoundary'
import { reportWebVitals } from '../lib/webVitals'
import '../shared/brandLoading.css'
import './secretary-redesign.css'

createRoot(document.getElementById('secretary-root')).render(
  <StrictMode><ErrorBoundary><Dashboard /></ErrorBoundary></StrictMode>,
)

reportWebVitals()
