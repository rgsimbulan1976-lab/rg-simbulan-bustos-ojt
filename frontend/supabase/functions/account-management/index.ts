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

const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } })

function validateConfig(): Response | null {
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json({ success: false, error: 'Account service is not configured.' }, 500)
  }
  return null
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return json({ success: false, error: 'Method not allowed.' }, 405)

  const configError = validateConfig()
  if (configError) return configError

  try {
    const authHeader = request.headers.get('Authorization')
    if (!authHeader) return json({ success: false, error: 'Authentication required.' }, 401)

    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: callerData, error: callerError } = await callerClient.auth.getUser()
    if (callerError || !callerData.user) return json({ success: false, error: 'Authentication required.' }, 401)

    const caller = callerData.user
    const { data: callerAccount, error: callerAccountError } = await admin
      .from('app_accounts')
      .select('role,is_active,account_status')
      .eq('user_id', caller.id)
      .maybeSingle()
    if (callerAccountError) throw callerAccountError
    // app_metadata is embedded in the access token and can be stale after an
    // account-role update. app_accounts is the authoritative, active-account
    // record, so use it for this server-side authorization check.
    if (!callerAccount || callerAccount.role !== 'admin'
      || !callerAccount.is_active || callerAccount.account_status !== 'active') {
      return json({ success: false, error: 'Only active administrators can manage accounts.' }, 403)
    }

    const body = await request.json()
    const action = String(body.action || '')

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
        .select('user_id,email,display_name,role,is_active,account_status,failed_login_attempts,created_at,updated_at')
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
          isActive: profile?.account_status === 'active' && profile?.is_active !== false,
          accountStatus: profile?.account_status || (profile?.is_active === false ? 'inactive' : 'active'),
          failedLoginAttempts: profile?.failed_login_attempts || 0,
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
      if (error) {
        const authMessage = String(error.message || '').toLowerCase()
        const emailExists = authMessage.includes('already')
          || authMessage.includes('registered')
          || authMessage.includes('duplicate')
        return json({
          success: false,
          error: emailExists
            ? 'An account already uses this email. Reactivate or edit the existing account, or use a different email.'
            : 'Supabase could not create this account. Check the email and password, then try again.',
        }, 400)
      }

      const userId = data.user.id
      const { error: accountError } = await admin.from('app_accounts').upsert({
        user_id: userId, email, display_name: displayName, role, is_active: isActive,
        account_status: isActive ? 'active' : 'inactive',
      })
      if (accountError) throw accountError
      if (role === 'staff') {
        const { error: profileError } = await admin.from('staff_profiles').upsert({
          user_id: userId, email, display_name: displayName, is_active: isActive,
        })
        if (profileError) throw profileError
        if (isActive) {
          const { error: assignmentError } = await admin.rpc('admin_set_staff_departments', {
            p_staff_id: userId,
            p_department_ids: departmentIds,
            p_admin_id: caller.id,
            p_reason: 'Initial staff department assignment',
          })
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
      const previousRole = existing.user.app_metadata?.role
      if (role === 'staff' && isActive) {
        const availabilityError = await checkDepartmentAvailability(departmentIds, userId)
        if (availabilityError) return json({ success: false, error: availabilityError }, 409)
      }
      const { data: existingAccount, error: existingAccountError } = await admin
        .from('app_accounts')
        .select('account_status')
        .eq('user_id', userId)
        .maybeSingle()
      if (existingAccountError) throw existingAccountError
      const accountStatus = isActive ? 'active' : existingAccount?.account_status === 'resigned' ? 'resigned' : 'inactive'
      const email = existing.user.email || ''
      const { error: updateError } = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { ...existing.user.app_metadata, role },
        user_metadata: { ...existing.user.user_metadata, display_name: displayName },
        ban_duration: isActive ? 'none' : '876000h',
      })
      if (updateError) throw updateError

      const { error: accountError } = await admin.from('app_accounts').upsert({
        user_id: userId, email, display_name: displayName, role, is_active: isActive,
        account_status: accountStatus,
      })
      if (accountError) throw accountError
      if (role === 'staff') {
        const { error: profileError } = await admin.from('staff_profiles').upsert({
          user_id: userId, email, display_name: displayName, is_active: isActive,
        })
        if (profileError) throw profileError
        if (isActive) {
          const { error: assignmentError } = await admin.rpc('admin_set_staff_departments', {
            p_staff_id: userId,
            p_department_ids: departmentIds,
            p_admin_id: caller.id,
            p_reason: String(body.assignmentReason || '').trim() || (
              previousRole === 'staff' ? 'Staff department assignments updated' : 'Staff member assigned to departments'
            ),
          })
          if (assignmentError) throw assignmentError
        }
      } else {
        if (previousRole === 'staff') {
          const { error: assignmentError } = await admin.rpc('admin_set_staff_departments', {
            p_staff_id: userId,
            p_department_ids: [],
            p_admin_id: caller.id,
            p_reason: String(body.assignmentReason || '').trim() || 'Staff role changed to Secretary',
          })
          if (assignmentError) throw assignmentError
        }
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
      let needsDepartment = false
      if (isActive && existing.user.app_metadata?.role === 'staff') {
        const { data: assignments, error: assignmentError } = await admin
          .from('staff_departments')
          .select('department_id')
          .eq('staff_id', userId)
        if (assignmentError) throw assignmentError
        needsDepartment = !assignments?.length
      }
      if (!isActive && existing.user.app_metadata?.role === 'staff') {
        const { error: assignmentError } = await admin.rpc('admin_set_staff_departments', {
          p_staff_id: userId,
          p_department_ids: [],
          p_admin_id: caller.id,
          p_reason: 'Staff account deactivated',
        })
        if (assignmentError) throw assignmentError
      }
      const { error: accountError } = await admin.from('app_accounts')
        .update({
          is_active: isActive,
          account_status: isActive ? 'active' : 'inactive',
          failed_login_attempts: isActive ? 0 : undefined,
          last_failed_login_at: isActive ? null : undefined,
          status_changed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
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
      return json({ success: true, needsDepartment })
    }

    if (action === 'preview_staff_handover') {
      const staffId = String(body.staffId || '')
      if (!staffId) return json({ success: false, error: 'Staff account is required.' }, 400)

      const [sourceResult, departmentsResult, stepsResult, completedResult, redoResult, profilesResult, accountResult, jobOrdersResult] = await Promise.all([
        admin.from('staff_profiles').select('user_id,email,display_name,is_active').eq('user_id', staffId).maybeSingle(),
        admin.from('staff_departments').select('department_id,departments(id,name)').eq('staff_id', staffId),
        admin.from('order_steps').select('id,owner_id,order_id,order_number,department_id,status,assigned_staff_id,note,reject_reason').eq('assigned_staff_id', staffId).in('status', ['Pending', 'In Progress', 'Needs Redo']),
        admin.from('order_steps').select('id').eq('assigned_staff_id', staffId).in('status', ['Completed', 'Done']),
        admin.from('order_steps').select('id').eq('assigned_staff_id', staffId).eq('status', 'Needs Redo'),
        admin.from('staff_profiles').select('user_id,email,display_name,is_active').eq('is_active', true).neq('user_id', staffId).order('display_name'),
        admin.from('app_accounts').select('user_id,account_status,role').eq('account_status', 'active').eq('role', 'staff'),
        admin.from('job_orders').select('owner_id,job_order_number,customer_name,raw_data'),
      ])
      const error = sourceResult.error || departmentsResult.error || stepsResult.error || completedResult.error || redoResult.error || profilesResult.error || accountResult.error || jobOrdersResult.error
      if (error) throw error
      if (!sourceResult.data?.is_active) return json({ success: false, error: 'This staff account is no longer active.' }, 400)

      const activeStaffIds = new Set((accountResult.data || []).map((account) => account.user_id))
      const orderById = new Map((jobOrdersResult.data || []).map((order) => [order.raw_data?.id, order]))
      const departmentById = new Map((departmentsResult.data || []).map((row) => [row.department_id, row.departments?.name || 'Department']))
      const steps = (stepsResult.data || []).map((step) => {
        const order = orderById.get(step.order_id)
        return {
          id: step.id,
          orderNumber: step.order_number || order?.job_order_number || '',
          customer: order?.customer_name || 'Customer not set',
          department: departmentById.get(step.department_id) || 'Department',
          status: step.status,
          rejectionReason: step.reject_reason || '',
          note: step.note || '',
        }
      })
      return json({
        success: true, preview: {
          previousStaff: { id: sourceResult.data.user_id, name: sourceResult.data.display_name || sourceResult.data.email },
          departments: [...new Set((departmentsResult.data || []).map((row) => row.departments?.name).filter(Boolean))],
          pendingCount: steps.filter((step) => step.status === 'Pending').length,
          inProgressCount: steps.filter((step) => step.status === 'In Progress').length,
          needsRedoCount: (redoResult.data || []).length,
          completedExcludedCount: (completedResult.data || []).length,
          steps,
          replacements: (profilesResult.data || []).filter((profile) => activeStaffIds.has(profile.user_id)).map((profile) => ({
            id: profile.user_id,
            name: profile.display_name || profile.email,
          })),
        }
      })
    }

    if (action === 'handover_staff') {
      const previousStaffId = String(body.previousStaffId || '')
      const replacementStaffId = String(body.replacementStaffId || '')
      const reason = 'resigned'
      if (!previousStaffId || !replacementStaffId) return json({ success: false, error: 'Choose the previous and replacement staff members.' }, 400)
      const { data, error } = await admin.rpc('execute_staff_handover', {
        p_previous_staff_id: previousStaffId,
        p_new_staff_id: replacementStaffId,
        p_reason: reason,
        p_admin_id: caller.id,
      })
      if (error) throw error
      const { error: authError } = await admin.auth.admin.updateUserById(previousStaffId, { ban_duration: '876000h' })
      if (authError) console.error('The resigned account was secured in the app but could not be banned in Auth.', authError)
      return json({ success: true, handover: data })
    }

    if (action === 'preview_secretary_handover') {
      const secretaryId = String(body.secretaryId || '')
      if (!secretaryId) return json({ success: false, error: 'Secretary account is required.' }, 400)
      const [sourceResult, replacementsResult, activeOrdersResult, completedOrdersResult] = await Promise.all([
        admin.from('app_accounts').select('user_id,email,display_name,role,account_status').eq('user_id', secretaryId).maybeSingle(),
        admin.from('app_accounts').select('user_id,email,display_name').eq('role', 'secretary').eq('account_status', 'active').neq('user_id', secretaryId).order('display_name'),
        admin.from('job_orders').select('owner_id,job_order_number,customer_name,current_department,status').eq('assigned_secretary_id', secretaryId).not('status', 'in', '(Completed,Cancelled)').order('created_on', { ascending: false }),
        admin.from('job_orders').select('job_order_number').eq('assigned_secretary_id', secretaryId).eq('status', 'Completed'),
      ])
      const error = sourceResult.error || replacementsResult.error || activeOrdersResult.error || completedOrdersResult.error
      if (error) throw error
      if (!sourceResult.data || sourceResult.data.role !== 'secretary' || sourceResult.data.account_status !== 'active') {
        return json({ success: false, error: 'This secretary account is no longer active.' }, 400)
      }
      return json({
        success: true, preview: {
          previousSecretary: { id: sourceResult.data.user_id, name: sourceResult.data.display_name || sourceResult.data.email },
          activeOrders: (activeOrdersResult.data || []).map((order) => ({
            number: order.job_order_number,
            customer: order.customer_name || 'Customer not set',
            department: order.current_department || 'Unassigned',
            status: order.status,
          })),
          completedExcludedCount: (completedOrdersResult.data || []).length,
          replacements: (replacementsResult.data || []).map((secretary) => ({
            id: secretary.user_id,
            name: secretary.display_name || secretary.email,
          })),
        }
      })
    }

    if (action === 'handover_secretary') {
      const previousSecretaryId = String(body.previousSecretaryId || '')
      const replacementSecretaryId = String(body.replacementSecretaryId || '')
      if (!previousSecretaryId || !replacementSecretaryId) return json({ success: false, error: 'Choose the previous and replacement secretaries.' }, 400)
      const { data, error } = await admin.rpc('execute_secretary_handover', {
        p_previous_secretary_id: previousSecretaryId,
        p_new_secretary_id: replacementSecretaryId,
        p_admin_id: caller.id,
      })
      if (error) throw error
      const { error: authError } = await admin.auth.admin.updateUserById(previousSecretaryId, { ban_duration: '876000h' })
      if (authError) console.error('The resigned secretary was secured in the app but could not be banned in Auth.', authError)
      return json({ success: true, handover: data })
    }

    if (action === 'preview_reactivate_staff') {
      const userId = String(body.userId || '')
      if (!userId) return json({ success: false, error: 'Staff account is required.' }, 400)

      const [accountResult, departmentsResult, ownershipResult, assignmentsResult, allAssignmentsResult] = await Promise.all([
        admin.from('app_accounts').select('user_id,email,display_name,role,account_status').eq('user_id', userId).maybeSingle(),
        admin.from('departments').select('id,name').eq('is_active', true).order('name'),
        admin.from('department_ownership_history')
          .select('department_id')
          .eq('previous_staff_id', userId)
          .order('effective_at', { ascending: false }),
        admin.from('staff_departments').select('department_id').eq('staff_id', userId),
        admin.from('staff_departments').select('staff_id,department_id'),
      ])
      const error = accountResult.error || departmentsResult.error || ownershipResult.error || assignmentsResult.error || allAssignmentsResult.error
      if (error) throw error
      if (!accountResult.data || accountResult.data.role !== 'staff'
        || !['inactive', 'resigned'].includes(accountResult.data.account_status)) {
        return json({ success: false, error: 'This staff account is not eligible for reactivation.' }, 400)
      }

      const departmentIds = [...new Set([
        ...(ownershipResult.data || []).map((row: { department_id: string }) => row.department_id),
        ...(assignmentsResult.data || []).map((row: { department_id: string }) => row.department_id),
      ])]
      const occupiedDepartmentIds = new Set((allAssignmentsResult.data || [])
        .filter((row: { staff_id: string }) => row.staff_id !== userId)
        .map((row: { department_id: string }) => row.department_id))

      return json({
        success: true, preview: {
          previousStaff: {
            id: accountResult.data.user_id,
            name: accountResult.data.display_name || accountResult.data.email,
          },
          departments: (departmentsResult.data || []).map((department: { id: string; name: string }) => ({
            id: department.id,
            name: department.name,
            previous: departmentIds.includes(department.id),
            occupied: occupiedDepartmentIds.has(department.id),
          })),
          previousDepartmentIds: departmentIds,
        }
      })
    }

    if (action === 'reactivate_staff') {
      const userId = String(body.userId || '')
      const departmentIds = Array.isArray(body.departmentIds)
        ? [...new Set(body.departmentIds.filter((id: unknown): id is string => typeof id === 'string'))]
        : []
      if (!userId) return json({ success: false, error: 'Staff account is required.' }, 400)
      if (!departmentIds.length) return json({ success: false, error: 'Select at least one available department before reactivation.' }, 400)

      const { data: existing, error: existingError } = await admin.auth.admin.getUserById(userId)
      if (existingError || !existing?.user) return json({ success: false, error: 'Staff account not found.' }, 404)

      const { data, error } = await admin.rpc('reactivate_staff_account_with_history', {
        p_staff_id: userId,
        p_admin_id: caller.id,
        p_department_ids: departmentIds,
      })
      if (error) throw error

      const { error: authError } = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { ...existing.user.app_metadata, role: 'staff' },
        ban_duration: 'none',
      })
      if (authError) throw authError

      return json({ success: true, reactivation: data })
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
      const userId = String(body.userId || '')
      if (!userId) return json({ success: false, error: 'Secretary account is required.' }, 400)
      if (userId === caller.id) return json({ success: false, error: 'You cannot delete the signed-in administrator account.' }, 400)

      const { data: targetAccount, error: targetAccountError } = await admin
        .from('app_accounts')
        .select('role,is_active,account_status')
        .eq('user_id', userId)
        .maybeSingle()
      if (targetAccountError) throw targetAccountError
      if (!targetAccount || targetAccount.role !== 'secretary') {
        return json({ success: false, error: 'Only Secretary accounts can be permanently deleted here.' }, 400)
      }
      if (targetAccount.is_active || targetAccount.account_status === 'active') {
        return json({ success: false, error: 'Deactivate or resign the Secretary account before permanently deleting it.' }, 409)
      }

      const { data: existingUser, error: userError } = await admin.auth.admin.getUserById(userId)
      if (userError || !existingUser?.user) return json({ success: false, error: 'Secretary account was not found in Auth.' }, 404)

      const { data: cleanup, error: cleanupError } = await admin.rpc('permanently_delete_secretary_account', {
        p_user_id: userId,
        p_admin_id: caller.id,
      })
      if (cleanupError) throw cleanupError

      const { error: deleteError } = await admin.auth.admin.deleteUser(userId)
      if (deleteError) {
        console.error('Secretary cleanup succeeded but Auth deletion failed.', deleteError)
        return json({
          success: false,
          error: 'Linked Job Order data was cleaned up, but Supabase Auth could not finish deleting this account. The account remains inactive; retry the deletion.',
        }, 502)
      }

      return json({ success: true, cleanup })
    }

    if (action === 'set_user_resigned') {
      const userId = String(body.userId || '')
      if (!userId) return json({ success: false, error: 'Account is required.' }, 400)
      if (userId === caller.id) return json({ success: false, error: 'You cannot resign your own account.' }, 400)
      const { data: existing } = await admin.auth.admin.getUserById(userId)
      if (!existing?.user) return json({ success: false, error: 'Account not found.' }, 404)
      const role = existing.user.app_metadata?.role
      if (!['secretary', 'staff'].includes(role)) return json({ success: false, error: 'Only Secretary and Staff accounts can be resigned.' }, 400)
      // Release staff department assignments on resign
      if (role === 'staff') {
        await admin.rpc('admin_set_staff_departments', {
          p_staff_id: userId,
          p_department_ids: [],
          p_admin_id: caller.id,
          p_reason: 'Staff account resigned',
        })
        await admin.from('staff_profiles').update({ is_active: false }).eq('user_id', userId)
      }
      const { error: accountError } = await admin.from('app_accounts').update({
        is_active: false,
        account_status: 'resigned',
        status_changed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq('user_id', userId)
      if (accountError) throw accountError
      const { error: authError } = await admin.auth.admin.updateUserById(userId, { ban_duration: '876000h' })
      if (authError) throw authError
      return json({ success: true })
    }

    return json({ success: false, error: 'Unknown action.' }, 400)
  } catch (error) {
    console.error(error)
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      return json({ success: false, error: 'That department was assigned to another staff member. Refresh the list and choose an available department.' }, 409)
    }
    if (error && typeof error === 'object' && 'code' in error && error.code === '23514' && 'message' in error) {
      return json({ success: false, error: String(error.message) }, 409)
    }
    if (error && typeof error === 'object' && 'code' in error && (error.code === 'PGRST202' || error.code === '42883')) {
      return json({ success: false, error: 'Permanent Secretary deletion is not configured. Apply migration 028 in this Supabase project, then retry.' }, 500)
    }
    return json({ success: false, error: 'The account operation could not be completed.' }, 500)
  }
})
