import { isSupabaseConfigured, supabase } from '../lib/supabase'

const WORKSPACE_TABLE = 'app_workspaces'
const PROOF_BUCKET = 'department-proofs'
const workspaceSaveQueues = new Map()

export const cloudEnabled = () => isSupabaseConfigured

export async function fetchCloudWorkspace() {
  if (!supabase) return null
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError) throw authError
  if (!user) return null
  const { data: workspaceRow, error: workspaceError } = await supabase
    .from(WORKSPACE_TABLE)
    .select('data')
    .eq('owner_id', user.id)
    .maybeSingle()
  if (workspaceError) throw workspaceError
  if (!workspaceRow?.data) return null
  return workspaceRow.data
}

export async function saveCloudWorkspace(workspace) {
  if (!supabase) return false
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError) throw authError
  if (!user) return false

  const previousSave = workspaceSaveQueues.get(user.id) || Promise.resolve()
  const currentSave = previousSave.catch(() => {}).then(async () => {
    const { error } = await supabase
      .from(WORKSPACE_TABLE)
      .upsert({ owner_id: user.id, data: workspace, updated_at: new Date().toISOString() })
    if (error) throw error
    return true
  })
  workspaceSaveQueues.set(user.id, currentSave)
  try {
    return await currentSave
  } finally {
    if (workspaceSaveQueues.get(user.id) === currentSave) workspaceSaveQueues.delete(user.id)
  }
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
