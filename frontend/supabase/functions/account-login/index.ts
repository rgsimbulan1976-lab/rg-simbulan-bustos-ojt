import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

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

  const configError = validateConfig()
  if (configError) return configError

  // GET — return attempt count for a given email (no password required)
  if (request.method === 'GET') {
    const url = new URL(request.url)
    const email = String(url.searchParams.get('email') || '').trim().toLowerCase()
    if (!email) return json({ failedAttempts: 0 })
    const { data: account } = await admin
      .from('app_accounts')
      .select('failed_login_attempts,account_status,role')
      .eq('email', email)
      .maybeSingle()
    // Only expose attempt count for non-admin accounts
    if (!account || account.role === 'admin') return json({ failedAttempts: 0 })
    return json({ failedAttempts: Number(account.failed_login_attempts || 0) })
  }

  if (request.method !== 'POST') return json({ success: false, error: 'Method not allowed.' }, 405)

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
      return json({
        success: false,
        accountLocked: true,
        failedAttempts,
        error: account.account_status === 'resigned'
          ? 'This account has resigned and cannot sign in.'
          : failedAttempts >= 5
            ? 'This account is locked after too many failed attempts. Ask an administrator to unlock it.'
            : 'This account is inactive. Ask an administrator to activate it.',
      }, 403)
    }

    if (isLegacyAdminLockout) {
      const { error: unbanError } = await admin.auth.admin.updateUserById(account.user_id, { ban_duration: 'none' })
      if (unbanError) throw unbanError
    }

    const { data, error } = await authClient.auth.signInWithPassword({ email, password })

    if (error || !data.user || !data.session) {
      if (account && account.role !== 'admin') {
        const failures = failedAttempts + 1
        const now = new Date().toISOString()

        // 3 attempts → inactive; 5 attempts → hard-locked
        const isHardLocked = failures >= 5
        const isSoftLocked = failures >= 3

        await admin.from('app_accounts').update({
          failed_login_attempts: failures,
          last_failed_login_at: now,
          is_active: !isSoftLocked,
          account_status: isSoftLocked ? 'inactive' : 'active',
          ...(isSoftLocked ? { status_changed_at: now } : {}),
          updated_at: now,
        }).eq('user_id', account.user_id)

        if (isSoftLocked) {
          await admin.from('staff_profiles').update({ is_active: false }).eq('user_id', account.user_id)
        }
        if (isHardLocked) {
          await admin.auth.admin.updateUserById(account.user_id, { ban_duration: '876000h' })
          await admin.from('app_accounts').update({
            account_status: 'locked',
            updated_at: now,
          }).eq('user_id', account.user_id)
          return json({
            success: false,
            accountLocked: true,
            failedAttempts: failures,
            error: 'This account is now locked after 5 failed attempts. Ask an administrator to unlock it.',
          }, 403)
        }
        if (isSoftLocked) {
          return json({
            success: false,
            accountLocked: true,
            failedAttempts: failures,
            error: 'This account is inactive after 3 failed password attempts. Ask an administrator to activate it.',
          }, 403)
        }
        return json({ success: false, failedAttempts: failures, error: 'Invalid email or password.' }, 401)
      }
      return json({ success: false, failedAttempts: 0, error: 'Invalid email or password.' }, 401)
    }

    const role = data.user.app_metadata?.role
    if (!account || (account.account_status !== 'active' && !isLegacyAdminLockout)
      || !['admin', 'secretary', 'staff'].includes(role)) {
      return json({ success: false, error: 'This account is not authorized to access the system.' }, 403)
    }

    // Successful login — reset counter
    await admin.from('app_accounts').update({
      failed_login_attempts: 0,
      last_failed_login_at: null,
      is_active: true,
      account_status: 'active',
      updated_at: new Date().toISOString(),
    }).eq('user_id', account.user_id)

    return json({
      success: true,
      failedAttempts: 0,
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
