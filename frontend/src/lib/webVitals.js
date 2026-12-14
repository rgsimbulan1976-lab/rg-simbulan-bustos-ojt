/**
 * Web Vitals monitoring — reports LCP, CLS, FID/INP, FCP, and TTFB to the
 * console in development, and to a configurable endpoint in production.
 *
 * Uses the native PerformanceObserver API — no external dependencies.
 *
 * HOW TO USE
 * ----------
 * Call reportWebVitals() once from any entry point after mount:
 *
 *   import { reportWebVitals } from '../lib/webVitals'
 *   reportWebVitals()   // logs to console in dev
 *
 * To send metrics to an analytics endpoint, pass a handler:
 *   reportWebVitals((metric) => {
 *     fetch('/api/vitals', { method: 'POST', body: JSON.stringify(metric) })
 *   })
 *
 * THRESHOLDS (Google Core Web Vitals — "Good" range)
 *   LCP  < 2500 ms
 *   CLS  < 0.1
 *   INP  < 200 ms
 *   FCP  < 1800 ms
 *   TTFB < 800 ms
 */

const THRESHOLDS = {
  LCP: 2500,
  CLS: 0.1,
  INP: 200,
  FCP: 1800,
  TTFB: 800,
  FID: 100,
}

/**
 * @typedef {{ name: string, value: number, rating: 'good'|'needs-improvement'|'poor', id: string }} Metric
 */

function rate(name, value) {
  const threshold = THRESHOLDS[name]
  if (threshold == null) return 'good'
  if (value <= threshold) return 'good'
  if (value <= threshold * 3) return 'needs-improvement'
  return 'poor'
}

function emit(name, value, handler) {
  const metric = { name, value: Math.round(name === 'CLS' ? value * 1000 : value) / (name === 'CLS' ? 1000 : 1), rating: rate(name, value), id: `${name}-${Date.now()}` }

  if (import.meta.env.DEV) {
    const color = { good: '#22c55e', 'needs-improvement': '#f59e0b', poor: '#ef4444' }[metric.rating]
    console.log(`%c[Web Vitals] ${metric.name}: ${metric.value}${name === 'CLS' ? '' : 'ms'} (${metric.rating})`, `color:${color};font-weight:bold`)
  }

  handler?.(metric)
}

/**
 * Observe Largest Contentful Paint.
 * @param {(metric: Metric) => void} [handler]
 */
function observeLCP(handler) {
  if (!('PerformanceObserver' in window)) return
  try {
    let lcpValue = 0
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        lcpValue = entry.startTime
      }
    })
    observer.observe({ type: 'largest-contentful-paint', buffered: true })
    // LCP is finalized when the user interacts or the page is hidden
    const report = () => { if (lcpValue) emit('LCP', lcpValue, handler) }
    addEventListener('visibilitychange', report, { once: true })
    addEventListener('pagehide', report, { once: true })
    addEventListener('click', report, { once: true })
    addEventListener('keydown', report, { once: true })
  } catch { /* PerformanceObserver entry type not supported */ }
}

/**
 * Observe Cumulative Layout Shift.
 * @param {(metric: Metric) => void} [handler]
 */
function observeCLS(handler) {
  if (!('PerformanceObserver' in window)) return
  try {
    let clsValue = 0
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) clsValue += entry.value
      }
    })
    observer.observe({ type: 'layout-shift', buffered: true })
    const report = () => emit('CLS', clsValue, handler)
    addEventListener('visibilitychange', report, { once: true })
    addEventListener('pagehide', report, { once: true })
  } catch { /* not supported */ }
}

/**
 * Observe First Input Delay (deprecated) or Interaction to Next Paint.
 * @param {(metric: Metric) => void} [handler]
 */
function observeINP(handler) {
  if (!('PerformanceObserver' in window)) return
  try {
    // INP (Chrome 96+)
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration > 0) emit('INP', entry.duration, handler)
      }
    })
    observer.observe({ type: 'event', buffered: true, durationThreshold: 16 })
  } catch {
    // Fall back to First Input Delay
    try {
      const fidObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          emit('FID', entry.processingStart - entry.startTime, handler)
        }
      })
      fidObserver.observe({ type: 'first-input', buffered: true })
    } catch { /* not supported */ }
  }
}

/**
 * Observe First Contentful Paint and Time to First Byte.
 * @param {(metric: Metric) => void} [handler]
 */
function observePaint(handler) {
  if (!('PerformanceObserver' in window)) return
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.name === 'first-contentful-paint') emit('FCP', entry.startTime, handler)
      }
    })
    observer.observe({ type: 'paint', buffered: true })
  } catch { /* not supported */ }

  // TTFB from navigation timing
  try {
    const nav = performance.getEntriesByType('navigation')[0]
    if (nav) emit('TTFB', nav.responseStart, handler)
  } catch { /* not supported */ }
}

/**
 * Start reporting Core Web Vitals.
 *
 * @param {(metric: Metric) => void} [handler]  Optional callback for each metric.
 *                                               Receives a Metric object.
 */
export function reportWebVitals(handler) {
  // Run after first paint so we don't block the initial render
  if (document.readyState === 'complete') {
    setTimeout(() => {
      observeLCP(handler)
      observeCLS(handler)
      observeINP(handler)
      observePaint(handler)
    }, 0)
  } else {
    addEventListener('load', () => {
      setTimeout(() => {
        observeLCP(handler)
        observeCLS(handler)
        observeINP(handler)
        observePaint(handler)
      }, 0)
    })
  }
}
