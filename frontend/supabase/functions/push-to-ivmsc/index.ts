/**
 * push-to-ivmsc — RG Simbulan Edge Function
 *
 * Called by supabaseStore.js (server-side) after a JO is saved.
 * Forwards the JO to IVMSC's sync-job-order Edge Function using a shared
 * secret. The IVMSC URL and secret are stored as Supabase Edge Function
 * secrets — never in browser code.
 *
 * Required secrets (set via: supabase secrets set KEY=value):
 *   IVMSC_FUNCTION_URL   https://pnnpvdvzjtkpvubjzhwz.supabase.co/functions/v1/sync-job-order
 *   IVMSC_SYNC_SECRET    A strong random string shared with IVMSC sync-job-order
 *
 * Request body from supabaseStore.js:
 *   {
 *     joNumber:      "JO-2026-0042",
 *     rgsJoId:       "uuid-of-the-rgs-internal-id",
 *     product:       "Dining Chair",
 *     quantity:      6,
 *     unit:          "pcs",
 *     customerName:  "...",
 *     service:       "...",
 *     description:   "...",
 *     priority:      "Normal",
 *     customerPhone: "...",
 *     customerEmail: "...",
 *     dueDate:       "2026-12-20",
 *     startDate:     "2026-12-10",
 *     sentBy:        "Maria Santos (Secretary)",
 *   }
 */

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

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ivmscFnUrl = Deno.env.get('IVMSC_FUNCTION_URL') ?? ''
const ivmscSyncSecret = Deno.env.get('IVMSC_SYNC_SECRET') ?? ''

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed.' }, 405)

  // --- Authenticate the caller as an active secretary or admin ---
  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json({ success: false, error: 'Authentication required.' }, 401)

  const callerClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  })
  const { data: userData, error: userError } = await callerClient.auth.getUser()
  if (userError || !userData.user) return json({ success: false, error: 'Authentication required.' }, 401)

  const role = userData.user.app_metadata?.role
  if (!['secretary', 'admin'].includes(role)) {
    return json({ success: false, error: 'Only secretaries and admins can push job orders.' }, 403)
  }

  // --- Validate payload ---
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json({ success: false, error: 'Invalid request body.' }, 400)
  }

  const joNumber = String(body.joNumber || '').trim()
  if (!joNumber) {
    return json({ success: false, error: 'joNumber is required.' }, 400)
  }
  if (!body.product || !body.quantity) {
    return json({ success: false, error: 'product and quantity are required.' }, 400)
  }

  console.log(`[push-to-ivmsc] Pushing JO ${joNumber} to IVMSC. Departments: ${JSON.stringify(body.assignedDepartments || [])}`)

  // --- Forward to IVMSC ---
  if (!ivmscFnUrl || !ivmscSyncSecret) {
    // IVMSC not configured — log and succeed silently so it never breaks RG Simbulan
    console.warn('[push-to-ivmsc] IVMSC_FUNCTION_URL or IVMSC_SYNC_SECRET not set. Skipping sync.')
    return json({ success: true, synced: false, reason: 'ivmsc_not_configured' })
  }

  const payload = {
    joNumber,
    rgsJoId: String(body.rgsJoId || ''),
    product: String(body.product || ''),
    quantity: Number(body.quantity || 0),
    unit: String(body.unit || 'pcs'),
    customerName: String(body.customerName || ''),
    service: String(body.service || ''),
    description: String(body.description || ''),
    priority: String(body.priority || 'Normal'),
    customerPhone: String(body.customerPhone || ''),
    customerEmail: String(body.customerEmail || ''),
    dueDate: String(body.dueDate || ''),
    startDate: String(body.startDate || ''),
    sentBy: String(body.sentBy || userData.user.email || ''),
    assignedDepartments: Array.isArray(body.assignedDepartments)
      ? body.assignedDepartments
      : [],
  }

  let ivmscResponse: Response
  try {
    ivmscResponse = await fetch(ivmscFnUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sync-secret': ivmscSyncSecret,
      },
      body: JSON.stringify(payload),
      // 10-second timeout — never block the Secretary's save for long
      signal: AbortSignal.timeout(10_000),
    })
  } catch (err) {
    console.error('[push-to-ivmsc] Network error reaching IVMSC:', err)
    // Degrade gracefully — the JO is already saved in RG Simbulan
    return json({ success: true, synced: false, reason: 'ivmsc_unreachable' })
  }

  if (!ivmscResponse.ok) {
    const text = await ivmscResponse.text().catch(() => '')
    console.error(`[push-to-ivmsc] IVMSC responded ${ivmscResponse.status}: ${text}`)
    return json({ success: true, synced: false, reason: 'ivmsc_error', status: ivmscResponse.status })
  }

  const result = await ivmscResponse.json().catch(() => ({}))
  return json({ success: true, synced: true, ivmsc: result })
})
