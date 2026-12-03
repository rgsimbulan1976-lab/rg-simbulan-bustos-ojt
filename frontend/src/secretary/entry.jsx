import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Dashboard from './Dashboard.jsx'

createRoot(document.getElementById('secretary-root')).render(
  <StrictMode><Dashboard /></StrictMode>,
)
