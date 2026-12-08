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

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return json({ success: false, error: 'Method not allowed.' }, 405)

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !serviceRoleKey) {
      return json({ success: false, error: 'Account service is not configured.' }, 500)
    }

    const authHeader = request.headers.get('Authorization')
    if (!authHeader) return json({ success: false, error: 'Authentication required.' }, 401)

    const callerClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: callerData, error: callerError } = await callerClient.auth.getUser()
    if (callerError || !callerData.user) return json({ success: false, error: 'Authentication required.' }, 401)

    const caller = callerData.user
    const callerRole = caller.app_metadata?.role
    if (callerRole !== 'admin') return json({ success: false, error: 'Only administrators can manage accounts.' }, 403)

    const body = await request.json()
    const action = String(body.action || '')
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    async function checkDepartmentAvailability(departmentIds: string[], excludeStaffId = '') {
      const requestedIds = [...new Set(departmentIds)]
      const { data: requestedDepartments, error: departmentError } = await admin
        .from('departments')
        .select('id,name')
        .eq('is_active', true)
        .in('id', requestedIds)
      if (departmentError) throw departmentError
      if ((requestedDepartments || []).length !== requestedIds.length) {
        return 'One or more selected departments are inactive or unavailable.'
      }

      const { data: assignments, error: assignmentError } = await admin
        .from('staff_departments')
        .select('staff_id,department_id')
        .in('department_id', requestedIds)
      if (assignmentError) throw assignmentError

      const otherStaffIds = [...new Set((assignments || [])
        .map((assignment) => assignment.staff_id)
        .filter((staffId) => staffId !== excludeStaffId))]
      if (!otherStaffIds.length) return null

      const { data: activeStaff, error: staffError } = await admin
        .from('staff_profiles')
        .select('user_id')
        .eq('is_active', true)
        .in('user_id', otherStaffIds)
      if (staffError) throw staffError

      const activeStaffIds = new Set((activeStaff || []).map((staff) => staff.user_id))
      const conflictingIds = new Set((assignments || [])
        .filter((assignment) => activeStaffIds.has(assignment.staff_id))
        .map((assignment) => assignment.department_id))
      if (!conflictingIds.size) return null

      const departmentNames = (requestedDepartments || [])
        .filter((department) => conflictingIds.has(department.id))
        .map((department) => department.name)
      return `Already assigned to another active staff member: ${departmentNames.join(', ')}.`
    }

    if (action === 'list_accounts') {
      const { data: authUsers, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
      if (error) throw error
      const ids = authUsers.users.map((user) => user.id)
      const { data: profiles, error: profileError } = await admin
        .from('app_accounts')
        .select('user_id,email,display_name,role,is_active,created_at,updated_at')
        .in('user_id', ids)
      if (profileError) throw profileError
      const profileById = new Map((profiles || []).map((profile) => [profile.user_id, profile]))

      const { data: assignments } = await admin
        .from('staff_departments')
        .select('staff_id,department_id,departments(name)')
      const departmentsByStaff = new Map<string, string[]>()
      for (const assignment of assignments || []) {
        const names = departmentsByStaff.get(assignment.staff_id) || []
        if (assignment.departments?.name) names.push(assignment.departments.name)
        departmentsByStaff.set(assignment.staff_id, names)
      }

      const accounts = authUsers.users.map((user) => {
        const profile = profileById.get(user.id)
        const role = profile?.role || user.app_metadata?.role || ''
        if (!['admin', 'secretary', 'staff'].includes(role)) return null
        return {
          id: user.id,
          email: profile?.email || user.email || '',
          displayName: profile?.display_name || user.user_metadata?.display_name || '',
          role,
          isActive: profile?.is_active ?? true,
          createdAt: profile?.created_at || user.created_at,
          departments: role === 'staff' ? (departmentsByStaff.get(user.id) || []) : [],
        }
      }).filter(Boolean)
      return json({ success: true, accounts })
    }

    if (action === 'get_departments') {
      const { data, error } = await admin
        .from('departments')
        .select('id,name,sort_order,is_active')
        .eq('is_active', true)
        .order('sort_order')
      if (error) throw error
      return json({ success: true, departments: data || [] })
    }

    if (action === 'create_user') {
      const displayName = String(body.displayName || '').trim()
      const email = String(body.email || '').trim().toLowerCase()
      const password = String(body.password || '')
      const role = String(body.role || '')
      const isActive = body.isActive !== false
      const departmentIds = Array.isArray(body.departmentIds)
        ? [...new Set(body.departmentIds.filter((id: unknown): id is string => typeof id === 'string'))]
        : []
      if (!displayName || !email || password.length < 8) {
        return json({ success: false, error: 'Display name, email, and an 8-character password are required.' }, 400)
      }
      if (!/^.+@.+\..+$/.test(email)) return json({ success: false, error: 'Enter a valid email address.' }, 400)
      if (!['secretary', 'staff'].includes(role)) return json({ success: false, error: 'Only Secretary and Staff accounts can be created here.' }, 400)
      if (role === 'staff' && isActive && departmentIds.length === 0) return json({ success: false, error: 'Active staff accounts require at least one department.' }, 400)
      if (role === 'staff' && isActive) {
        const availabilityError = await checkDepartmentAvailability(departmentIds)
        if (availabilityError) return json({ success: false, error: availabilityError }, 409)
      }

      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        app_metadata: { role },
        user_metadata: { display_name: displayName },
      })
      if (error) return json({ success: false, error: 'Unable to create account. The email may already be in use.' }, 400)

      const userId = data.user.id
      const { error: accountError } = await admin.from('app_accounts').upsert({
        user_id: userId, email, display_name: displayName, role, is_active: isActive,
      })
      if (accountError) throw accountError
      if (role === 'staff') {
        const { error: profileError } = await admin.from('staff_profiles').upsert({
          user_id: userId, email, display_name: displayName, is_active: isActive,
        })
        if (profileError) throw profileError
        if (isActive) {
          const { error: assignmentError } = await admin.from('staff_departments').insert(departmentIds.map((departmentId: string) => ({
            staff_id: userId, department_id: departmentId,
          })))
          if (assignmentError) throw assignmentError
        }
      }
      return json({ success: true, accountId: userId })
    }

    if (action === 'update_user') {
      const userId = String(body.userId || '')
      const displayName = String(body.displayName || '').trim()
      const role = String(body.role || '')
      const isActive = body.isActive !== false
      const departmentIds = Array.isArray(body.departmentIds)
        ? [...new Set(body.departmentIds.filter((id: unknown): id is string => typeof id === 'string'))]
        : []
      if (!userId || !displayName) return json({ success: false, error: 'Account and display name are required.' }, 400)
      if (!['secretary', 'staff'].includes(role)) return json({ success: false, error: 'Unsafe role change is not allowed.' }, 400)
      if (role === 'staff' && isActive && departmentIds.length === 0) return json({ success: false, error: 'Active staff accounts require at least one department.' }, 400)
      if (userId === caller.id) return json({ success: false, error: 'The signed-in administrator cannot change their own role or status this way.' }, 400)

      const { data: existing } = await admin.auth.admin.getUserById(userId)
      if (!existing?.user) return json({ success: false, error: 'Account not found.' }, 404)
      if (role === 'staff' && isActive) {
        const availabilityError = await checkDepartmentAvailability(departmentIds, userId)
        if (availabilityError) return json({ success: false, error: availabilityError }, 409)
      }
      const email = existing.user.email || ''
      const { error: updateError } = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { ...existing.user.app_metadata, role },
        user_metadata: { ...existing.user.user_metadata, display_name: displayName },
        ban_duration: isActive ? 'none' : '876000h',
      })
      if (updateError) throw updateError

      const { error: accountError } = await admin.from('app_accounts').upsert({
        user_id: userId, email, display_name: displayName, role, is_active: isActive,
      })
      if (accountError) throw accountError
      if (role === 'staff') {
        const { error: profileError } = await admin.from('staff_profiles').upsert({
          user_id: userId, email, display_name: displayName, is_active: isActive,
        })
        if (profileError) throw profileError
        if (isActive) {
          const { error: deleteAssignmentError } = await admin.from('staff_departments').delete().eq('staff_id', userId)
          if (deleteAssignmentError) throw deleteAssignmentError
          const { error: assignmentError } = await admin.from('staff_departments').insert(departmentIds.map((departmentId: string) => ({
            staff_id: userId, department_id: departmentId,
          })))
          if (assignmentError) throw assignmentError
        } else {
          const { error: deleteAssignmentError } = await admin.from('staff_departments').delete().eq('staff_id', userId)
          if (deleteAssignmentError) throw deleteAssignmentError
        }
      } else {
        const { error: deleteAssignmentError } = await admin.from('staff_departments').delete().eq('staff_id', userId)
        if (deleteAssignmentError) throw deleteAssignmentError
        const { error: deleteProfileError } = await admin.from('staff_profiles').delete().eq('user_id', userId)
        if (deleteProfileError) throw deleteProfileError
      }
      return json({ success: true })
    }

    if (action === 'set_user_active') {
      const userId = String(body.userId || '')
      const isActive = body.isActive === true
      if (!userId) return json({ success: false, error: 'Account is required.' }, 400)
      if (userId === caller.id) return json({ success: false, error: 'You cannot deactivate or activate your own account from this action.' }, 400)
      const { data: existing } = await admin.auth.admin.getUserById(userId)
      if (!existing?.user) return json({ success: false, error: 'Account not found.' }, 404)
      if (isActive && existing.user.app_metadata?.role === 'staff') {
        const { data: assignments, error: assignmentError } = await admin
          .from('staff_departments')
          .select('department_id')
          .eq('staff_id', userId)
        if (assignmentError) throw assignmentError
        if (!assignments?.length) {
          return json({ success: false, error: 'Assign at least one department in Edit account before activating this staff member.' }, 400)
        }
      }
      if (!isActive) {
        const { error: assignmentError } = await admin.from('staff_departments').delete().eq('staff_id', userId)
        if (assignmentError) throw assignmentError
      }
      const { error: accountError } = await admin.from('app_accounts')
        .update({ is_active: isActive, updated_at: new Date().toISOString() })
        .eq('user_id', userId)
      if (accountError) throw accountError
      const { error: profileError } = await admin.from('staff_profiles')
        .update({ is_active: isActive })
        .eq('user_id', userId)
      if (profileError && existing.user.app_metadata?.role === 'staff') throw profileError
      const { error: authError } = await admin.auth.admin.updateUserById(userId, {
        ban_duration: isActive ? 'none' : '876000h',
      })
      if (authError) throw authError
      return json({ success: true })
    }

    if (action === 'reset_password') {
      const userId = String(body.userId || '')
      const password = String(body.password || '')
      if (!userId || password.length < 8) return json({ success: false, error: 'A password of at least 8 characters is required.' }, 400)
      const { error } = await admin.auth.admin.updateUserById(userId, { password })
      if (error) throw error
      return json({ success: true })
    }

    if (action === 'delete_user') {
      return json({ success: false, error: 'Permanent account deletion is disabled. Archive the account instead.' }, 400)
    }

    return json({ success: false, error: 'Unknown action.' }, 400)
  } catch (error) {
    console.error(error)
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      return json({ success: false, error: 'That department was assigned to another staff member. Refresh the list and choose an available department.' }, 409)
    }
    return json({ success: false, error: 'The account operation could not be completed.' }, 500)
  }
})
