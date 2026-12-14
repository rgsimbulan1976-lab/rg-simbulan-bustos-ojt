/**
 * Centralised error utilities used across all roles.
 *
 * Keeps error message extraction consistent and avoids the same
 * "error instanceof Error ? error.message : String(error)" pattern
 * scattered through every component.
 */

/**
 * Extract a readable message from any thrown value.
 *
 * @param {unknown} error
 * @param {string} [fallback]
 * @returns {string}
 */
export function getMessage(error, fallback = 'An unexpected error occurred.') {
  if (!error) return fallback
  if (typeof error === 'string') return error || fallback

  // Supabase wraps HTTP errors in { message, details, hint }
  const supabaseMessage = [
    typeof error.message === 'string' ? error.message : '',
    typeof error.details === 'string' ? error.details : '',
    typeof error.hint === 'string' ? error.hint : '',
  ].filter(Boolean).join(' — ')
  if (supabaseMessage) return supabaseMessage

  return fallback
}

/**
 * Returns true when the error is a Supabase / PostgreSQL permission denial.
 * Useful to decide between showing "run migration X" vs a generic message.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isPermissionError(error) {
  if (!error || typeof error !== 'object') return false
  const code = String(error.code || '')
  const message = String(error.message || '').toLowerCase()
  return code === '42501' || message.includes('row-level security') || message.includes('not authorized')
}

/**
 * Returns true when the error looks like a network/connectivity failure.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isNetworkError(error) {
  if (!error) return false
  const message = String(error?.message || error).toLowerCase()
  return (
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('load failed') ||
    message.includes('the internet connection appears to be offline')
  )
}

/**
 * Map a raw error to a user-friendly string appropriate for the context.
 *
 * @param {unknown} error
 * @param {string} context  Short description of what was attempted, e.g. "load job orders"
 * @returns {string}
 */
export function toUserMessage(error, context = '') {
  if (isNetworkError(error)) {
    return 'No internet connection. Check your network and try again.'
  }
  if (isPermissionError(error)) {
    return context
      ? `Access denied while trying to ${context}. Contact an administrator.`
      : 'Access denied. Contact an administrator.'
  }
  const raw = getMessage(error)
  // Strip internal Postgres/Supabase noise for production
  if (import.meta.env.PROD) {
    if (/\b(postgres|pg|supabase|rpc|sql|relation|schema)\b/i.test(raw)) {
      return context
        ? `Unable to ${context}. Please try again or contact support.`
        : 'An unexpected server error occurred. Please try again.'
    }
  }
  return raw
}
