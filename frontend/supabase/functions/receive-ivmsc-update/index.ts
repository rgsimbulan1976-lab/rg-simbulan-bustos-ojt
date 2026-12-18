/**
 * receive-ivmsc-update — RG Simbulan Edge Function
 *
 * Called by IVMSC's send-to-secretary Edge Function when GIBO completes
 * the BOM and all production documents and clicks "Send to Secretary".
 *
 * Validates the shared secret, upserts jo_ivmsc_status, and inserts a
 * Secretary notification so the Secretary sees the update immediately.
 *
 * Required secrets:
 *   RGS_SYNC_SECRET   A strong random string shared with IVMSC send-to-secretary
 */

import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sync-secret',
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
const rgsSyncSecret = Deno.env.get('RGS_SYNC_SECRET') ?? ''

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed.' }, 405)

  // --- Validate shared secret ---
  const incomingSecret = req.headers.get('x-sync-secret') ?? ''
  if (!rgsSyncSecret || incomingSecret !== rgsSyncSecret) {
    console.warn('[receive-ivmsc-update] Invalid or missing sync secret.')
    return json({ success: false, error: 'Unauthorized.' }, 401)
  }

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json({ success: false, error: 'Invalid request body.' }, 400)
  }

  const joNumber = String(body.joNumber || '').trim()
  if (!joNumber) return json({ success: false, error: 'joNumber is required.' }, 400)

  const giboStatus = String(body.giboStatus || 'sent_to_secretary')
  const bomStatus = String(body.bomStatus || '')
  const bomId = String(body.bomId || '')
  const productionFileCount = Number(body.productionFileCount || 0)
  const productionCatsComplete = Number(body.productionCategoriesComplete || 0)
  const departmentReadiness = Array.isArray(body.departmentReadiness) ? body.departmentReadiness : []
  const materialTotal = Number(body.materialTotal || 0)
  const materialReady = Number(body.materialReady || 0)
  const sentToSecretaryAt = body.sentToSecretaryAt ? String(body.sentToSecretaryAt) : null
  const rgsJoId = String(body.rgsJoId || '')
  const bomMaterials = Array.isArray(body.bomMaterials) ? body.bomMaterials : []

  // --- Upsert jo_ivmsc_status ---
  const { error: upsertError } = await admin
    .from('jo_ivmsc_status')
    .upsert({
      jo_number: joNumber,
      rgs_jo_id: rgsJoId || null,
      gibo_status: giboStatus,
      bom_status: bomStatus || null,
      bom_id: bomId || null,
      production_file_count: productionFileCount,
      production_categories_complete: productionCatsComplete,
      department_readiness: departmentReadiness,
      material_total: materialTotal,
      material_ready: materialReady,
      sent_to_secretary_at: sentToSecretaryAt,
      bom_materials: bomMaterials,
      last_synced_at: new Date().toISOString(),
    }, { onConflict: 'jo_number' })

  if (upsertError) {
    console.error('[receive-ivmsc-update] Upsert error:', upsertError)
    return json({ success: false, error: 'Failed to update integration status.' }, 500)
  }

  // --- Notify secretaries when GIBO sends the JO back ---
  if (giboStatus === 'sent_to_secretary') {
    // Find all active secretary user IDs and the shared workspace owner
    const { data: secretaries } = await admin
      .from('app_accounts')
      .select('user_id')
      .eq('role', 'secretary')
      .eq('is_active', true)
      .eq('account_status', 'active')

    const { data: registry } = await admin
      .from('app_workspace_registry')
      .select('owner_id')
      .eq('workspace_key', 'main')
      .maybeSingle()

    const ownerIdForNotif = registry?.owner_id ?? null

    if (ownerIdForNotif && secretaries && secretaries.length > 0) {
      const notifications = secretaries.map((s) => ({
        owner_id: ownerIdForNotif,
        user_id: s.user_id,
        message: `GIBO has completed BOM and production documents for ${joNumber}. The job order is ready for review.`,
        order_id: joNumber,
        is_read: false,
      }))
      const { error: notifError } = await admin.from('notifications').insert(notifications)
      if (notifError) {
        console.error('[receive-ivmsc-update] Notification insert error:', notifError)
      }
    }
  }

  return json({ success: true, joNumber, giboStatus })
})
