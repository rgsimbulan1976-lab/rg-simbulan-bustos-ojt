import { supabase } from './supabase'
import { countOpenDepartmentJobs } from './staffWorkload'

const STAFF_PROOF_BUCKET = 'staff-proofs'
const MAX_PROOF_SIZE = 10 * 1024 * 1024
const ALLOWED_PROOF_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

function formatProofUploadError(error) {
  const message = error instanceof Error ? error.message : String(error || '')
  const status = error && typeof error === 'object' ? error.statusCode || error.status : ''
  if (status === 403 || /row-level security|not authorized/i.test(message)) {
    return new Error('Proof upload was denied. Start the assigned production step first, then try again.')
  }
  if (status === 400 || /bucket not found|invalid.*key/i.test(message)) {
    return new Error('Proof photo could not be uploaded. Refresh the page and try the photo again.')
  }
  return error instanceof Error ? error : new Error('Proof upload failed.')
}

function requireSupabase() {
  if (!supabase) {
    throw new Error('Supabase is not configured. Add the project URL and publishable key first.')
  }
  return supabase
}

const OPEN_STEP_STATUSES = ['Pending', 'In Progress', 'Needs Redo']

const parseTimestamp = (value) => {
  const time = new Date(value || 0).getTime()
  return Number.isFinite(time) ? time : 0
}

export async function fetchStaffDirectory() {
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const stepFields = 'order_id,department_id,status,assigned_staff_id,started_at,completed_at,updated_at'
  const client = requireSupabase()
  const [staffResult, departmentResult, assignmentResult, openStepsResult, completedTodayResult] = await Promise.all([
    client.from('staff_profiles').select('user_id,email,display_name,is_active').order('display_name'),
    client.from('departments').select('id,name,sort_order,is_active').eq('is_active', true).order('sort_order'),
    client.from('staff_departments').select('staff_id,department_id'),
    client.from('order_steps')
      .select(stepFields)
      .in('status', OPEN_STEP_STATUSES),
    client.from('order_steps')
      .select('id,order_id,department_id,assigned_staff_id,completed_by,started_at,completed_at,updated_at')
      .eq('status', 'Completed')
      .gte('completed_at', startOfToday.toISOString()),
  ])

  const error = staffResult.error || departmentResult.error || assignmentResult.error
    || openStepsResult.error || completedTodayResult.error
  if (error) throw error

  const departments = departmentResult.data || []
  const staffRows = staffResult.data || []
  const openSteps = openStepsResult.data || []
  const completedToday = completedTodayResult.data || []
  const departmentIdsByStaff = new Map()
  for (const assignment of assignmentResult.data || []) {
    const assigned = departmentIdsByStaff.get(assignment.staff_id) || []
    assigned.push(assignment.department_id)
    departmentIdsByStaff.set(assignment.staff_id, assigned)
  }

  const staff = staffRows.map((person) => {
    const departmentIds = departmentIdsByStaff.get(person.user_id) || []
    const ownOpenSteps = openSteps.filter((step) => step.assigned_staff_id === person.user_id)
    const openDepartmentJobs = countOpenDepartmentJobs(openSteps, departmentIds)
    const ownCompletedToday = completedToday.filter((step) => (
      step.completed_by === person.user_id || step.assigned_staff_id === person.user_id
    ))
    let lastActivity = 0
    for (const step of [...ownOpenSteps, ...ownCompletedToday]) {
      for (const value of [step.updated_at, step.started_at, step.completed_at]) {
        lastActivity = Math.max(lastActivity, parseTimestamp(value))
      }
    }
    return {
      ...person,
      departmentIds,
      workload: {
        inProgress: ownOpenSteps.filter((step) => step.status === 'In Progress').length,
        needsRedo: ownOpenSteps.filter((step) => step.status === 'Needs Redo').length,
        completedToday: ownCompletedToday.length,
        openDepartmentJobs,
        waiting: openSteps.filter((step) => (
          step.status === 'Pending' && departmentIds.includes(step.department_id)
        )).length,
      },
      lastActivity: lastActivity ? new Date(lastActivity).toISOString() : '',
    }
  })

  return { departments, staff }
}

export async function saveStaffDepartments(staffId, departmentIds) {
  const client = requireSupabase()
  const { error } = await client.rpc('save_staff_departments', {
    p_staff_id: staffId,
    p_department_ids: departmentIds,
  })
  if (error) throw error
}

export async function fetchMyStaffData() {
  const client = requireSupabase()
  const { data: authData, error: authError } = await client.auth.getUser()
  if (authError) throw authError
  if (!authData.user) return null

  const userId = authData.user.id
  const [profileResult, assignmentResult, departmentResult] = await Promise.all([
    client.from('staff_profiles')
      .select('user_id,email,display_name,is_active')
      .eq('user_id', userId)
      .maybeSingle(),
    client.from('staff_departments').select('department_id').eq('staff_id', userId),
    client.from('departments').select('id,name,sort_order').eq('is_active', true).order('sort_order'),
  ])

  const error = profileResult.error || assignmentResult.error || departmentResult.error
  if (error) throw error
  if (!profileResult.data) return { user: authData.user, profile: null, departments: [] }

  const departmentIds = new Set((assignmentResult.data || []).map(({ department_id }) => department_id))
  return {
    user: authData.user,
    profile: profileResult.data,
    departments: (departmentResult.data || []).filter(({ id }) => departmentIds.has(id)),
  }
}

export async function fetchStaffQueue() {
  const client = requireSupabase()
  const [stepsResult, ordersResult, departmentsResult] = await Promise.all([
    client.from('order_steps')
      .select('id,owner_id,order_id,order_number,department_id,sequence,status,assigned_staff_id,started_at,completed_at,note,reject_reason,is_parallel,paused_at,pause_reason')
      .in('status', ['Pending', 'In Progress', 'Needs Redo'])
      .order('sequence', { ascending: true }),
    client.from('job_orders')
      .select('owner_id,job_order_number,customer_name,service,due_date,priority,status,raw_data'),
    client.from('departments').select('id,name,sort_order'),
  ])
  const error = stepsResult.error || ordersResult.error || departmentsResult.error
  if (error) throw error

  const orderByStableId = new Map((ordersResult.data || []).map((order) => [order.raw_data?.id, order]))
  const departmentById = new Map((departmentsResult.data || []).map((department) => [department.id, department]))
  const today = new Date()
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const priorityRank = { Urgent: 0, Normal: 1, Low: 2 }
  const statusRank = { 'Needs Redo': 0, 'In Progress': 1, Pending: 2 }

  const mappedSteps = (stepsResult.data || [])
    .map((step) => {
      const order = orderByStableId.get(step.order_id)
      const rawOrder = order?.raw_data || {}
      return {
        ...step,
        department: departmentById.get(step.department_id) || null,
        order: order ? {
          ...order,
          number: order.job_order_number || step.order_number || '',
          customerName: order.customer_name || '',
          service: order.service || '',
          dueDate: order.due_date || rawOrder.dueDate || '',
          priority: order.priority || rawOrder.priority || 'Normal',
          description: rawOrder.description || '',
          notes: rawOrder.notes || '',
        } : null,
      }
    })
  const missingOrders = mappedSteps.filter((step) => !step.order)
  if (missingOrders.length) {
    throw new Error(`${missingOrders.length} queue step${missingOrders.length === 1 ? '' : 's'} link to a Job Order that is not available. Ask the Secretary to check the order data.`)
  }

  return mappedSteps.sort((left, right) => {
      const leftOverdue = left.order.dueDate && left.order.dueDate < todayKey ? 0 : 1
      const rightOverdue = right.order.dueDate && right.order.dueDate < todayKey ? 0 : 1
      return leftOverdue - rightOverdue
        || (priorityRank[left.order.priority] ?? 1) - (priorityRank[right.order.priority] ?? 1)
        || (statusRank[left.status] ?? 3) - (statusRank[right.status] ?? 3)
        || String(left.order.dueDate).localeCompare(String(right.order.dueDate))
        || left.sequence - right.sequence
    })
}

export async function fetchStaffWorkspaceData() {
  const client = requireSupabase()
  const [stepsResult, ordersResult, departmentsResult, activityResult] = await Promise.all([
    client.from('order_steps')
      .select('id,owner_id,order_id,order_number,department_id,sequence,status,assigned_staff_id,started_at,completed_at,note,reject_reason,approved_at,is_parallel,updated_at,paused_at,pause_reason')
      .order('updated_at', { ascending: false }),
    client.from('job_orders')
      .select('owner_id,job_order_number,customer_name,service,description,status,priority,due_date,created_on,completed_on,raw_data'),
    client.from('departments').select('id,name,sort_order'),
    client.from('activity_log')
      .select('id,action,details,created_at,order_id,order_step_id')
      .order('created_at', { ascending: false })
      .limit(12),
  ])
  const error = stepsResult.error || ordersResult.error || departmentsResult.error || activityResult.error
  if (error) throw error

  const orderByStableId = new Map((ordersResult.data || []).map((order) => [order.raw_data?.id, order]))
  const departmentById = new Map((departmentsResult.data || []).map((department) => [department.id, department]))
  const stepsByOrderId = new Map()
  for (const step of stepsResult.data || []) {
    const steps = stepsByOrderId.get(step.order_id) || []
    steps.push({ ...step, department: departmentById.get(step.department_id) || null })
    stepsByOrderId.set(step.order_id, steps)
  }

  const unmatchedSteps = [...stepsByOrderId.keys()].filter((orderId) => !orderByStableId.has(orderId))
  if (unmatchedSteps.length) {
    throw new Error(`${unmatchedSteps.length} assigned department step${unmatchedSteps.length === 1 ? '' : 's'} link to a Job Order that is not available. Ask the Secretary to check the order data.`)
  }

  const orders = [...stepsByOrderId.entries()].map(([orderId, steps]) => {
    const orderRow = orderByStableId.get(orderId)
    const raw = orderRow.raw_data || {}
    return {
      id: orderId,
      number: orderRow.job_order_number || steps[0]?.order_number || '',
      customerName: orderRow.customer_name || '',
      customerPhone: raw.customerPhone || '',
      customerEmail: raw.customerEmail || '',
      customerAddress: raw.customerAddress || '',
      service: orderRow.service || '',
      description: orderRow.description || '',
      status: orderRow.status || 'New',
      priority: orderRow.priority || 'Normal',
      dueDate: orderRow.due_date || raw.dueDate || '',
      dueTime: raw.dueTime || '',
      createdOn: orderRow.created_on || raw.createdAt || '',
      completedOn: orderRow.completed_on || raw.completedAt || '',
      items: Array.isArray(raw.lineItems) ? raw.lineItems : [],
      steps: steps.sort((left, right) => left.sequence - right.sequence),
    }
  })

  const orderById = new Map(orders.map((order) => [order.id, order]))
  const activities = (activityResult.data || []).map((activity) => ({
    ...activity,
    order: orderById.get(activity.order_id) || null,
  }))

  return { orders, activities }
}

export async function fetchStaffStepDetails(stepId) {
  const client = requireSupabase()
  const { data: step, error: stepError } = await client.from('order_steps')
    .select('id,owner_id,order_id,order_number,department_id,sequence,status,assigned_staff_id,started_at,completed_at,note,reject_reason,is_parallel,paused_at,pause_reason')
    .eq('id', stepId)
    .maybeSingle()
  if (stepError) throw stepError
  if (!step) throw new Error('This production step is no longer available in your department queue.')

  const [orderResult, itemResult, proofsResult] = await Promise.all([
    client.from('job_orders')
      .select('owner_id,job_order_number,customer_name,service,description,due_date,priority,status,current_department,created_on,raw_data')
      .eq('owner_id', step.owner_id)
      .filter('raw_data->>id', 'eq', step.order_id)
      .maybeSingle(),
    client.from('job_order_items')
      .select('item_index,quantity,unit,item')
      .eq('owner_id', step.owner_id)
      .eq('order_source_id', step.order_id)
      .order('item_index'),
    client.from('proofs')
      .select('id,file_path,note,uploaded_at')
      .eq('owner_id', step.owner_id)
      .eq('order_step_id', step.id)
      .order('uploaded_at', { ascending: false }),
  ])
  const error = orderResult.error || itemResult.error || proofsResult.error
  if (error) throw error
  if (!orderResult.data) throw new Error('The Job Order linked to this step is unavailable.')

  const [departmentResult, userResult] = await Promise.all([
    client.from('departments').select('id,name,sort_order').eq('id', step.department_id).maybeSingle(),
    client.auth.getUser(),
  ])
  if (departmentResult.error) throw departmentResult.error
  if (userResult.error) throw userResult.error
  if (!userResult.data.user) throw new Error('Your staff session has expired. Sign in again.')

  const proofs = await Promise.all((proofsResult.data || []).map(async (proof) => {
    const { data, error: urlError } = await client.storage.from(STAFF_PROOF_BUCKET)
      .createSignedUrl(proof.file_path, 60 * 60)
    if (urlError) throw urlError
    return { ...proof, signedUrl: data.signedUrl }
  }))

  const rawOrder = orderResult.data.raw_data || {}
  return {
    step: { ...step, department: departmentResult.data },
    order: {
      ...orderResult.data,
      number: orderResult.data.job_order_number || step.order_number || '',
      customerName: orderResult.data.customer_name || '',
      service: orderResult.data.service || '',
      dueDate: orderResult.data.due_date || rawOrder.dueDate || '',
      priority: orderResult.data.priority || rawOrder.priority || 'Normal',
      status: orderResult.data.status || rawOrder.status || 'New',
      currentDepartment: orderResult.data.current_department || rawOrder.currentDepartment || '',
      createdOn: orderResult.data.created_on || rawOrder.createdAt || '',
      dueTime: rawOrder.dueTime || '',
      assignedDepartments: Array.isArray(rawOrder.assignedDepartments) ? rawOrder.assignedDepartments : [],
      description: rawOrder.description || '',
      notes: rawOrder.notes || '',
      customerPhone: rawOrder.customerPhone || '',
      customerEmail: rawOrder.customerEmail || '',
      customerAddress: rawOrder.customerAddress || '',
      raw_data: undefined,
    },
    items: itemResult.data || [],
    proofs,
    user: userResult.data.user,
  }
}

export async function startStaffStep(stepId) {
  const client = requireSupabase()
  const { error } = await client.rpc('start_order_step', { p_step_id: stepId })
  if (error) throw error
}

export async function acceptStaffStep(stepId) {
  const client = requireSupabase()
  const { error } = await client.rpc('accept_order_step', { p_step_id: stepId })
  if (error) throw error
}

export async function completeStaffStep(stepId, note) {
  const client = requireSupabase()
  const { error } = await client.rpc('complete_order_step', {
    p_step_id: stepId,
    p_note: note.trim(),
  })
  if (error) throw error
}

export async function pauseStaffStep(stepId, reason) {
  const client = requireSupabase()
  const { error } = await client.rpc('pause_order_step', {
    p_step_id: stepId,
    p_reason: reason.trim(),
  })
  if (error) throw error
}

export async function resumeStaffStep(stepId) {
  const client = requireSupabase()
  const { error } = await client.rpc('resume_order_step', { p_step_id: stepId })
  if (error) throw error
}

async function compressProofImage(file) {
  if (!ALLOWED_PROOF_TYPES.has(file.type)) {
    throw new Error(`${file.name}: choose a JPG, PNG, or WebP image.`)
  }
  if (file.size > MAX_PROOF_SIZE) {
    throw new Error(`${file.name}: the image must be 10 MB or smaller.`)
  }

  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Your browser could not prepare this image for upload.')
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82))
  if (!blob) throw new Error(`${file.name}: image compression failed.`)
  const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 80) || 'proof'
  return new File([blob], `${baseName}.webp`, { type: 'image/webp' })
}

export async function uploadStaffProofs({ ownerId, orderId, stepId, userId, files, note }) {
  const client = requireSupabase()
  if (!files.length) throw new Error('Choose at least one proof photo before uploading.')

  const uploadedPaths = []
  try {
    for (const file of files) {
      const compressedFile = await compressProofImage(file)
      const safeOrderId = String(orderId).replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 100) || 'order'
      const path = `${ownerId}/${safeOrderId}/${stepId}/${userId}/${crypto.randomUUID()}-${compressedFile.name}`
      const { error } = await client.storage.from(STAFF_PROOF_BUCKET)
        .upload(path, compressedFile, { contentType: compressedFile.type, upsert: false })
      if (error) throw error
      uploadedPaths.push(path)
    }

    const { error } = await client.from('proofs').insert(uploadedPaths.map((filePath) => ({
      owner_id: ownerId,
      order_step_id: stepId,
      uploaded_by: userId,
      file_path: filePath,
      note: note.trim(),
    })))
    if (error) throw error
    return uploadedPaths.length
  } catch (error) {
    if (uploadedPaths.length) {
      const { error: cleanupError } = await client.storage.from(STAFF_PROOF_BUCKET).remove(uploadedPaths)
      if (cleanupError) {
        throw new Error(`${error instanceof Error ? error.message : 'Proof upload failed.'} Cleanup also failed: ${cleanupError.message}`)
      }
    }
    throw formatProofUploadError(error)
  }
}

export function subscribeToMyStaffData(userId, onChange, onError) {
  const client = requireSupabase()
  const channel = client.channel(`staff-profile-${userId}`)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'staff_departments',
      filter: `staff_id=eq.${userId}`,
    }, onChange)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'staff_profiles',
      filter: `user_id=eq.${userId}`,
    }, onChange)
    .subscribe((status, error) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        onError?.(error || new Error(`Realtime connection ${status.toLowerCase()}.`))
      }
    })

  return () => {
    client.removeChannel(channel)
  }
}

export function subscribeToStaffQueue(onChange, onError) {
  const client = requireSupabase()
  const channel = client.channel(`staff-queue-${crypto.randomUUID()}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'order_steps' }, onChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'proofs' }, onChange)
    .subscribe((status, error) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        onError?.(error || new Error(`Realtime connection ${status.toLowerCase()}.`))
      }
    })

  return () => {
    client.removeChannel(channel)
  }
}
