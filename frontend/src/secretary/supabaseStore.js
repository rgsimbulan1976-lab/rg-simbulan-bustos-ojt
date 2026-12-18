import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { getUserAppRole } from '../lib/appRole'
import { pushJoToIvmsc } from '../lib/ivmscIntegration'

const WORKSPACE_TABLE = 'app_workspaces'
const PROOF_BUCKET = 'department-proofs'
const STAFF_PROOF_BUCKET = 'staff-proofs'
const workspaceSaveQueues = new Map()
let sharedWorkspaceOwnerPromise

export const cloudEnabled = () => isSupabaseConfigured

function getWorkspaceRpcError(error, user, action) {
  const email = user?.email
  if (getUserAppRole(user) === 'staff') {
    return Object.assign(
      new Error(`The signed-in account${email ? ` ${email}` : ''} is a Staff account and cannot ${action}. Sign in with the Secretary account to manage Job Orders.`),
      { code: '42501' },
    )
  }
  if (error?.code !== '42501') return error
  const account = email ? ` for ${email}` : ''
  return Object.assign(
    new Error(`Supabase denied ${action}${account}. Run migration 014 in the app's Supabase project, then sign in again.`),
    { code: error.code },
  )
}

async function getSharedWorkspaceOwnerId() {
  if (!supabase) return null
  if (!sharedWorkspaceOwnerPromise) {
    sharedWorkspaceOwnerPromise = supabase.rpc('current_app_workspace_owner_id')
      .then(({ data, error }) => {
        if (error) throw error
        if (!data) throw new Error('The shared workspace is not configured. Run the shared workspace migration in Supabase.')
        return data
      })
  }
  try {
    return await sharedWorkspaceOwnerPromise
  } catch (error) {
    sharedWorkspaceOwnerPromise = undefined
    throw error
  }
}

export async function fetchCloudWorkspace() {
  if (!supabase) return null
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError) throw authError
  if (!user) return null
  if (getUserAppRole(user) === 'staff') {
    throw getWorkspaceRpcError({ code: '42501' }, user, 'access the Secretary workspace')
  }
  const { data: workspaceData, error: workspaceError } = await supabase
    .rpc('get_shared_workspace')
  if (workspaceError) throw getWorkspaceRpcError(workspaceError, user, 'access the Secretary workspace')
  return workspaceData || null
}

export async function saveCloudWorkspace(workspace) {
  if (!supabase) return false
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError) throw authError
  if (!user) return false
  if (getUserAppRole(user) === 'staff') {
    // A Staff sign-in uses the same Supabase browser session as an already-open
    // Secretary tab. Move the stale tab out of the Secretary workspace before
    // it can show a misleading save failure or create an unsaved Job Order.
    if (typeof window !== 'undefined') window.location.replace('/src/staff/index.html')
    return false
  }
  const ownerId = await getSharedWorkspaceOwnerId()

  const previousSave = workspaceSaveQueues.get(ownerId) || Promise.resolve()
  const currentSave = previousSave.catch(() => { }).then(async () => {
    const { error } = await supabase
      .rpc('save_shared_workspace', { p_workspace: workspace })
    if (error) {
      if (error.code === '42501') throw getWorkspaceRpcError(error, user, 'save Secretary workspace data')
      const detail = [error.message, error.details, error.hint].filter(Boolean).join(' ')
      throw new Error(detail || 'Unable to save the shared workspace.')
    }

    // Push every non-draft JO to IVMSC after a successful save.
    // Fire-and-forget — never throws, never blocks the Secretary's save.
    const orders = Array.isArray(workspace?.orders) ? workspace.orders : []
    for (const order of orders) {
      if (!order.isDraft && order.number && String(order.number).trim()) {
        void pushJoToIvmsc(order, user)
      }
    }

    return true
  })
  workspaceSaveQueues.set(ownerId, currentSave)
  try {
    return await currentSave
  } finally {
    if (workspaceSaveQueues.get(ownerId) === currentSave) workspaceSaveQueues.delete(ownerId)
  }
}

export async function subscribeToCloudWorkspace(onWorkspace, onError) {
  if (!supabase) return () => { }
  const ownerId = await getSharedWorkspaceOwnerId()
  // React Strict Mode can briefly mount this subscription twice in development.
  // A unique channel name prevents Supabase from trying to add callbacks to an
  // already-subscribed Realtime channel.
  const subscriptionId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`

  return new Promise((resolve, reject) => {
    let settled = false
    let disposed = false
    const channel = supabase
      .channel(`app-workspace-${ownerId}-${subscriptionId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: WORKSPACE_TABLE,
        filter: `owner_id=eq.${ownerId}`,
      }, (payload) => {
        if (payload.eventType === 'DELETE') {
          onError(new Error('The shared workspace row was deleted.'))
          return
        }
        if (payload.new?.data) onWorkspace(payload.new.data)
      })
      .subscribe((status, error) => {
        if (disposed) return
        if (status === 'SUBSCRIBED') {
          if (!settled) {
            settled = true
            resolve(() => {
              disposed = true
              void supabase.removeChannel(channel)
            })
          } else {
            fetchCloudWorkspace().then((workspace) => {
              if (workspace) onWorkspace(workspace)
            }).catch(onError)
          }
          return
        }
        if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status) && !disposed) {
          const subscriptionError = error || new Error(`Realtime subscription ${status.toLowerCase()}.`)
          if (!settled) {
            settled = true
            disposed = true
            void supabase.removeChannel(channel)
            reject(subscriptionError)
          } else {
            onError(subscriptionError)
          }
        }
      })
  })
}

export async function fetchSecretaryOrderProgress(orderId) {
  if (!supabase) return []
  const ownerId = await getSharedWorkspaceOwnerId()
  const { data: steps, error: stepsError } = await supabase
    .from('order_steps')
    .select('id,department_id,sequence,status,updated_at,started_at,completed_at,assigned_staff_id,started_by,completed_by')
    .eq('owner_id', ownerId)
    .eq('order_id', orderId)
    .order('sequence')
  if (stepsError) throw stepsError
  if (!steps?.length) return []

  const stepIds = steps.map((step) => step.id)
  const departmentIds = [...new Set(steps.map((step) => step.department_id))]
  const staffIds = [...new Set(steps.flatMap((step) => [step.assigned_staff_id, step.started_by, step.completed_by]).filter(Boolean))]
  const [departmentsResult, proofsResult, staffResult] = await Promise.all([
    supabase.from('departments').select('id,name').in('id', departmentIds),
    supabase.from('proofs')
      .select('id,order_step_id,file_path,uploaded_at')
      .eq('owner_id', ownerId)
      .in('order_step_id', stepIds)
      .order('uploaded_at'),
    staffIds.length
      ? supabase.from('staff_profiles').select('user_id,display_name,email').in('user_id', staffIds)
      : Promise.resolve({ data: [], error: null }),
  ])
  const error = departmentsResult.error || proofsResult.error || staffResult.error
  if (error) throw error

  const departmentById = new Map((departmentsResult.data || []).map((department) => [department.id, department.name]))
  const staffNameById = new Map((staffResult.data || []).map((person) => [
    person.user_id,
    person.display_name || person.email || 'Staff',
  ]))
  const proofsByStepId = new Map()
  for (const proof of proofsResult.data || []) {
    const { data, error: signedUrlError } = await supabase.storage
      .from(STAFF_PROOF_BUCKET)
      .createSignedUrl(proof.file_path, 60 * 60)
    if (signedUrlError) throw signedUrlError
    const proofs = proofsByStepId.get(proof.order_step_id) || []
    proofs.push({ ...proof, signedUrl: data.signedUrl })
    proofsByStepId.set(proof.order_step_id, proofs)
  }
  return steps.map((step) => ({
    ...step,
    department: departmentById.get(step.department_id) || '',
    assignedStaffName: staffNameById.get(step.assigned_staff_id) || '',
    handledStaffName: staffNameById.get(step.completed_by) || staffNameById.get(step.assigned_staff_id) || '',
    proofs: proofsByStepId.get(step.id) || [],
  }))
}

export async function fetchOrderStepAssignmentHistory(orderId) {
  if (!supabase || !orderId) return []
  const ownerId = await getSharedWorkspaceOwnerId()
  const { data: history, error } = await supabase
    .from('order_step_assignment_history')
    .select('id,order_number,order_step_id,department_id,previous_staff_id,previous_staff_name,new_staff_id,new_staff_name,previous_status,current_status,reason,changed_at')
    .eq('owner_id', ownerId)
    .eq('order_id', orderId)
    .order('changed_at', { ascending: false })
  if (error) throw error
  if (!history?.length) return []

  const departmentIds = [...new Set(history.map((entry) => entry.department_id).filter(Boolean))]
  const { data: departments, error: departmentsError } = await (departmentIds.length
    ? supabase.from('departments').select('id,name').in('id', departmentIds)
    : Promise.resolve({ data: [], error: null }))
  if (departmentsError) throw departmentsError
  const departmentNames = new Map((departments || []).map((department) => [department.id, department.name]))

  return history.map((entry) => ({
    ...entry,
    department_name: departmentNames.get(entry.department_id) || 'Department',
  }))
}

export async function fetchSecretaryOrderStepStates(orderIds) {
  if (!supabase || !orderIds.length) return []
  const ownerId = await getSharedWorkspaceOwnerId()
  const { data: steps, error: stepsError } = await supabase
    .from('order_steps')
    .select('id,order_id,order_number,department_id,sequence,status,assigned_staff_id,started_by,completed_by,started_at,completed_at')
    .eq('owner_id', ownerId)
    .in('order_id', orderIds)
    .order('sequence')
  if (stepsError) throw stepsError
  if (!steps?.length) return []

  const departmentIds = [...new Set(steps.map((step) => step.department_id))]
  const { data: departments, error: departmentsError } = await supabase
    .from('departments')
    .select('id,name,sort_order')
    .in('id', departmentIds)
  if (departmentsError) throw departmentsError

  const departmentById = new Map((departments || []).map((department) => [department.id, department]))
  return steps.map((step) => ({
    ...step,
    department: departmentById.get(step.department_id)?.name || '',
    departmentSortOrder: departmentById.get(step.department_id)?.sort_order ?? Number.MAX_SAFE_INTEGER,
  })).sort((left, right) => left.departmentSortOrder - right.departmentSortOrder || left.sequence - right.sequence)
}

export async function subscribeToSecretaryOrderProgress(onChange, onError) {
  if (!supabase) return () => { }
  const ownerId = await getSharedWorkspaceOwnerId()
  const channel = supabase.channel(`secretary-order-progress-${ownerId}-${crypto.randomUUID()}`)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'order_steps',
      filter: `owner_id=eq.${ownerId}`,
    }, onChange)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'proofs',
      filter: `owner_id=eq.${ownerId}`,
    }, onChange)
    .subscribe((status, error) => {
      if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
        onError?.(error || new Error(`Staff progress subscription ${status.toLowerCase()}.`))
      }
    })

  return () => {
    void supabase.removeChannel(channel)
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
