import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import StaffApp from './StaffApp'
import ErrorBoundary from '../shared/ErrorBoundary'
import { reportWebVitals } from '../lib/webVitals'
import '../shared/brandLoading.css'

createRoot(document.getElementById('root')).render(
  <StrictMode><ErrorBoundary><StaffApp /></ErrorBoundary></StrictMode>,
)

reportWebVitals()
