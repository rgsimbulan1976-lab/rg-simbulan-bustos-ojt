import { useEffect, useState } from 'react'
import { fetchCloudWorkspace } from '../secretary/supabaseStore'

// Keep the existing authenticated workspace fetch and RLS boundary.
// Realtime subscription changes belong to Phase 2.
export default function useDashboardWorkspace(initialWorkspace, normalize) {
  const [workspace, setWorkspace] = useState(initialWorkspace)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  useEffect(() => {
    let active = true
    fetchCloudWorkspace().then((result) => {
      if (active) { setWorkspace(normalize(result)); setLoadError('') }
    }).catch((error) => {
      if (active) setLoadError(error?.message || 'Unable to load shared workspace records.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [normalize])
  return { workspace, setWorkspace, loading, loadError }
}
