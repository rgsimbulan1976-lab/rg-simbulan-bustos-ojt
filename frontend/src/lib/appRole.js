export function getUserAppRole(user) {
  const role = user?.app_metadata?.role
  if (role === 'staff') return 'staff'
  if (role === 'admin' || role === 'secretary') return role
  return ''
}

export async function getAppAccountStatus(supabase, user) {
  if (!supabase || !user?.id) return { isActive: true, status: 'active', role: getUserAppRole(user) }
  const { data, error } = await supabase
    .from('app_accounts')
    .select('role,is_active,account_status')
    .eq('user_id', user.id)
    .maybeSingle()
  if (error) return { isActive: true, status: 'active', role: getUserAppRole(user) }
  if (!data) return { isActive: true, status: 'active', role: getUserAppRole(user) }
  const status = data.account_status || (data.is_active === false ? 'inactive' : 'active')
  // 'locked' (5 attempts) and 'inactive' (3 attempts) both prevent access
  return { isActive: status === 'active' && data.is_active !== false, status, role: data.role || getUserAppRole(user) }
}
