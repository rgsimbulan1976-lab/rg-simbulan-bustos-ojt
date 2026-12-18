/**
 * ivmscIntegration.js
 *
 * All communication between RG Simbulan and IVMSC lives here.
 * No other file imports from this module except supabaseStore.js
 * (for push) and the Secretary dashboard (for status reads).
 *
 * Functions exported:
 *   pushJoToIvmsc(order, user)         — called after Secretary saves a JO
 *   fetchIvmscStatuses(joNumbers)      — bulk-fetch statuses for visible JOs
 *   subscribeToIvmscStatus(onChange)   — Realtime subscription on jo_ivmsc_status
 */

import { supabase, isSupabaseConfigured } from './supabase'

/**
 * Maps an RG Simbulan order object to the payload expected by push-to-ivmsc.
 * Keeps the mapping in one place so changes to the order shape don't scatter.
 */
function buildPushPayload(order, sentBy) {
  const raw = order.raw_data || order
  return {
    joNumber: order.number || order.job_order_number || '',
    rgsJoId: order.id || raw.id || '',
    product: order.service || raw.service || order.number || '',
    quantity: Number(
      (Array.isArray(raw.lineItems) && raw.lineItems.length)
        ? raw.lineItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0)
        : raw.quantity || order.quantity || 1
    ),
    unit: raw.unit || 'pcs',
    customerName: order.customer_name || raw.customerName || '',
    service: order.service || raw.service || '',
    description: order.description || raw.description || '',
    priority: order.priority || raw.priority || 'Normal',
    customerPhone: raw.customerPhone || '',
    customerEmail: raw.customerEmail || '',
    dueDate: order.due_date || raw.dueDate || '',
    startDate: raw.createdAt || '',
    sentBy: sentBy || 'Secretary',
    // Department route — drives BOM section pre-population in IVMSC
    assignedDepartments: Array.isArray(raw.assignedDepartments)
      ? raw.assignedDepartments
      : [],
  }
}

/**
 * Push a saved JO to IVMSC.
 * Fetches the department route from job_order_department_steps (ordered by
 * step_position) so GIBO sees the exact sequence the Secretary set.
 * Fire-and-forget — never throws, never blocks the Secretary's save.
 *
 * @param {object} order  — the saved order object from supabaseStore
 * @param {object} user   — the authenticated Supabase user
 */
export async function pushJoToIvmsc(order, user) {
  if (!isSupabaseConfigured || !supabase) return
  if (!order?.number && !order?.job_order_number) return
  if (order.isDraft) return

  const joNumber = order.number || order.job_order_number || ''
  if (!joNumber || !String(joNumber).trim()) return

  // Read assignedDepartments directly from the order's raw_data.
  // This is always populated by the Secretary when assigning departments.
  // No extra DB query needed — no RLS issues.
  const raw = order.raw_data || order
  const assignedDepartments = Array.isArray(raw.assignedDepartments)
    ? raw.assignedDepartments
    : []

  console.log(`[ivmscIntegration] JO ${joNumber} departments:`, assignedDepartments, '| order keys:', Object.keys(order))

  const payload = buildPushPayload(order, user?.email || 'Secretary')
  payload.assignedDepartments = assignedDepartments

  try {
    const { error } = await supabase.functions.invoke('push-to-ivmsc', {
      body: payload,
    })
    if (error) {
      console.warn('[ivmscIntegration] push-to-ivmsc error:', error.message)
    }
  } catch (err) {
    console.warn('[ivmscIntegration] push-to-ivmsc network error:', err)
  }
}

/**
 * Fetch IVMSC integration statuses for a list of JO numbers.
 * Returns a Map keyed by jo_number for O(1) lookup in the JO list.
 *
 * @param {string[]} joNumbers
 * @returns {Promise<Map<string, object>>}
 */
export async function fetchIvmscStatuses(joNumbers) {
  if (!isSupabaseConfigured || !supabase || !joNumbers.length) {
    return new Map()
  }

  try {
    const { data, error } = await supabase.rpc('get_jo_ivmsc_status', {
      p_jo_numbers: joNumbers,
    })
    if (error) {
      console.warn('[ivmscIntegration] fetchIvmscStatuses error:', error.message)
      return new Map()
    }
    return new Map((data || []).map((row) => [row.jo_number, row]))
  } catch (err) {
    console.warn('[ivmscIntegration] fetchIvmscStatuses network error:', err)
    return new Map()
  }
}

/**
 * Subscribe to Realtime changes on jo_ivmsc_status.
 * Calls onChange() whenever any row is inserted or updated.
 * Returns an unsubscribe function.
 *
 * @param {function} onChange
 * @returns {function} unsubscribe
 */
export function subscribeToIvmscStatus(onChange) {
  if (!isSupabaseConfigured || !supabase) return () => { }

  const channel = supabase
    .channel('jo-ivmsc-status-changes')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'jo_ivmsc_status' },
      onChange,
    )
    .subscribe()

  return () => { supabase.removeChannel(channel) }
}

/**
 * Returns a human-readable label for the gibo_status value.
 * Used in the JO list status chip.
 *
 * @param {string|undefined} giboStatus
 * @returns {{ label: string, tone: string }}
 */
export function getGiboStatusDisplay(giboStatus) {
  switch (giboStatus) {
    case 'bom_in_progress': return { label: 'BOM in progress', tone: 'active' }
    case 'ready_for_secretary': return { label: 'Ready for review', tone: 'ready' }
    case 'sent_to_secretary': return { label: 'Docs ready', tone: 'completed' }
    case 'pending':
    default: return { label: 'Awaiting GIBO', tone: 'pending' }
  }
}

/**
 * Returns a short summary string for the production documents status.
 * Used inside the order drawer.
 *
 * @param {object} status  — a row from jo_ivmsc_status
 * @returns {string}
 */
export function getProductionDocsLabel(status) {
  if (!status) return ''
  const complete = Number(status.production_categories_complete || 0)
  if (complete >= 3) return 'BOM · Drawing · Cutting List · Work Program'
  if (complete === 0 && !status.bom_id) return 'No documents yet'
  const parts = []
  if (status.bom_status && status.bom_status !== 'draft') parts.push('BOM ✓')
  else parts.push('BOM pending')
  parts.push(`${complete}/3 production files`)
  return parts.join(' · ')
}
