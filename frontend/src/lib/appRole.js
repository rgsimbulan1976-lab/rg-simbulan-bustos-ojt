export function getUserAppRole(user) {
  const role = user?.app_metadata?.role
  if (role === 'staff') return 'staff'
  if (role === 'admin' || role === 'secretary') return role
  return ''
}

export async function getAppAccountStatus(supabase, user) {
  if (!supabase || !user?.id) return { isActive: true, role: getUserAppRole(user) }
  const { data, error } = await supabase
    .from('app_accounts')
    .select('role,is_active')
    .eq('user_id', user.id)
    .maybeSingle()
  if (error) return { isActive: true, role: getUserAppRole(user) }
  if (!data) return { isActive: true, role: getUserAppRole(user) }
  return { isActive: data.is_active !== false, role: data.role || getUserAppRole(user) }
}
