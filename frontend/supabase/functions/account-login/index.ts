import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

// Module-level singleton clients - reused across invocations (warm starts)
// This avoids the overhead of creating new Supabase clients on every request
const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const authClient = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } })
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } })

function validateConfig(): Response | null {
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json({ success: false, error: 'Login service is not configured.' }, 500)
  }
  return null
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return json({ success: false, error: 'Method not allowed.' }, 405)

  const configError = validateConfig()
  if (configError) return configError

  try {
    const body = await request.json()
    const email = String(body.email || '').trim().toLowerCase()
    const password = String(body.password || '')
    if (!email || !password) return json({ success: false, error: 'Enter your email and password.' }, 400)
    const { data: account, error: accountError } = await admin
      .from('app_accounts')
      .select('user_id,role,is_active,account_status,failed_login_attempts,last_failed_login_at')
      .eq('email', email)
      .maybeSingle()
    if (accountError) throw accountError

    const failedAttempts = Number(account?.failed_login_attempts || 0)
    const isLegacyAdminLockout = account?.role === 'admin'
      && account.account_status === 'inactive'
      && account.is_active === false
      && failedAttempts >= 3
      && Boolean(account.last_failed_login_at)

    if (account && account.account_status !== 'active' && !isLegacyAdminLockout) {
      return json({ success: false, accountLocked: true, error: account.account_status === 'resigned'
        ? 'This account has resigned and cannot sign in.'
        : 'This account is inactive. Ask an administrator to activate it.' }, 403)
    }

    if (isLegacyAdminLockout) {
      const { error: unbanError } = await admin.auth.admin.updateUserById(account.user_id, { ban_duration: 'none' })
      if (unbanError) throw unbanError
    }

    const { data, error } = await authClient.auth.signInWithPassword({ email, password })
    if (error || !data.user || !data.session) {
      if (account && account.role !== 'admin') {
        const failures = failedAttempts + 1
        const isLocked = failures >= 3
        const now = new Date().toISOString()
        const { error: updateError } = await admin.from('app_accounts').update({
          failed_login_attempts: failures,
          last_failed_login_at: now,
          is_active: !isLocked,
          account_status: isLocked ? 'inactive' : 'active',
          status_changed_at: isLocked ? now : undefined,
          updated_at: now,
        }).eq('user_id', account.user_id)
        if (updateError) throw updateError
        if (isLocked) {
          await admin.from('staff_profiles').update({ is_active: false }).eq('user_id', account.user_id)
          await admin.auth.admin.updateUserById(account.user_id, { ban_duration: '876000h' })
          return json({ success: false, accountLocked: true, error: 'This account is inactive after three failed password attempts. Ask an administrator to activate it.' }, 403)
        }
      }
      return json({ success: false, error: 'Invalid email or password.' }, 401)
    }

    const role = data.user.app_metadata?.role
    if (!account || (account.account_status !== 'active' && !isLegacyAdminLockout)
      || !['admin', 'secretary', 'staff'].includes(role)) {
      return json({ success: false, error: 'This account is not authorized to access the system.' }, 403)
    }

    const { error: resetError } = await admin.from('app_accounts').update({
      failed_login_attempts: 0,
      last_failed_login_at: null,
      is_active: true,
      account_status: 'active',
      updated_at: new Date().toISOString(),
    }).eq('user_id', account.user_id)
    if (resetError) throw resetError

    return json({
      success: true,
      session: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      },
    })
  } catch (error) {
    console.error(error)
    return json({ success: false, error: 'Unable to sign in right now. Please try again.' }, 500)
  }
})
