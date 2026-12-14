import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * General-purpose hook for async data fetching.
 *
 * Replaces the repetitive pattern:
 *   const [data, setData] = useState(null)
 *   const [loading, setLoading] = useState(true)
 *   const [error, setError] = useState('')
 *   useEffect(() => { let active = true; fn().then(...).finally(...) }, [deps])
 *
 * Usage:
 *   const { data, loading, error, reload } = useAsync(fetchOrders, [userId])
 *
 * @template T
 * @param {() => Promise<T>} fn         Async function to call. Recreate it with
 *                                       useCallback when it depends on variables.
 * @param {unknown[]}        deps        Re-run when any dep changes (like useEffect).
 * @param {{ initial?: T, skip?: boolean }} [options]
 *   initial  — value before first load completes (default: null)
 *   skip     — when true, don't fetch at all (useful for conditional fetching)
 *
 * @returns {{ data: T|null, loading: boolean, error: string, reload: () => void }}
 */
export default function useAsync(fn, deps = [], { initial = null, skip = false } = {}) {
  const [data, setData] = useState(initial)
  const [loading, setLoading] = useState(!skip)
  const [error, setError] = useState('')
  // Track the latest invocation so stale responses don't update state
  const runId = useRef(0)

  const run = useCallback(() => {
    if (skip) return
    const id = ++runId.current
    setLoading(true)
    setError('')
    fn()
      .then((result) => {
        if (runId.current !== id) return
        setData(result)
        setError('')
      })
      .catch((err) => {
        if (runId.current !== id) return
        setError(err instanceof Error ? err.message : String(err || 'An unexpected error occurred.'))
      })
      .finally(() => {
        if (runId.current !== id) return
        setLoading(false)
      })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skip, fn, ...deps])

  useEffect(() => {
    run()
  }, [run])

  return { data, loading, error, reload: run }
}
