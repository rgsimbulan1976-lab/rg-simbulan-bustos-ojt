/**
 * Validates that required environment variables are present at startup.
 * Call this once from each entry point before mounting the React app.
 *
 * Missing variables are reported to the console in development so the
 * developer can fix their .env.local.  In production a missing variable is
 * a deployment error and we surface a readable message in the UI.
 *
 * @returns {{ ok: boolean, missing: string[] }}
 */
export function validateEnv() {
  const required = [
    'VITE_SUPABASE_URL',
    'VITE_SUPABASE_PUBLISHABLE_KEY',
  ]

  const missing = required.filter((key) => {
    const value = import.meta.env[key]
    return !value || value.startsWith('your_') || value === ''
  })

  if (missing.length > 0 && import.meta.env.DEV) {
    console.warn(
      '[validateEnv] The following environment variables are missing or use placeholder values:\n' +
      missing.map((key) => `  • ${key}`).join('\n') +
      '\n\nCopy frontend/.env.example to frontend/.env.local and fill in the real values.',
    )
  }

  return { ok: missing.length === 0, missing }
}
