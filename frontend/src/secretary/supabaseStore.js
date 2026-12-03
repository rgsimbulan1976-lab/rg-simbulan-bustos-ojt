import { isSupabaseConfigured, supabase } from '../lib/supabase'

const WORKSPACE_TABLE = 'app_workspaces'
const PROOF_BUCKET = 'department-proofs'

export const cloudEnabled = () => isSupabaseConfigured

export async function fetchCloudWorkspace() {
  if (!supabase) return null
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data, error } = await supabase.from(WORKSPACE_TABLE).select('data').eq('owner_id', user.id).maybeSingle()
  if (error) throw error
  return data?.data || null
}

export async function saveCloudWorkspace(workspace) {
  if (!supabase) return false
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return false
  const { error } = await supabase.from(WORKSPACE_TABLE).upsert({ owner_id: user.id, data: workspace, updated_at: new Date().toISOString() })
  if (error) throw error
  return true
}

export async function uploadDepartmentProofs(orderId, department, files) {
  if (!supabase) return []
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return []
  const uploads = await Promise.all(files.map(async (file) => {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '-')
    const path = `${user.id}/${orderId || 'drafts'}/${department}/${crypto.randomUUID()}-${safeName}`
    const { error } = await supabase.storage.from(PROOF_BUCKET).upload(path, file, { contentType: file.type, upsert: false })
    if (error) throw error
    const { data } = supabase.storage.from(PROOF_BUCKET).getPublicUrl(path)
    return data.publicUrl
  }))
  return uploads
}
