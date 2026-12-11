-- Migration 037: Performance indexes and RPC functions for staff/secretary dashboards
-- Run after 036_admin_staff_notifications.sql
-- This migration adds indexes to support the optimized frontend queries and RPC functions
-- to replace multi-query patterns with single database calls.

-- ============================================================================
-- PART 1: PERFORMANCE INDEXES
-- ============================================================================

-- Index for staff queue queries: filter by assigned_staff_id and active statuses
-- Supports fetchStaffDirectory() and get_staff_step_details() RPC
CREATE INDEX IF NOT EXISTS order_steps_staff_queue_active_idx
  ON public.order_steps (assigned_staff_id, status, sequence)
  WHERE status IN ('Pending', 'In Progress', 'Needs Redo');

-- Index for department queue queries: filter by department_id and active statuses
-- Supports department workload views
CREATE INDEX IF NOT EXISTS order_steps_department_queue_active_idx
  ON public.order_steps (department_id, status, sequence)
  WHERE status IN ('Pending', 'In Progress', 'Needs Redo');

-- Index for notification queries: user_id + is_read + created_at DESC
-- Supports fetchStaffWorkspaceData() and get_staff_dashboard() RPC
CREATE INDEX IF NOT EXISTS notifications_user_read_created_idx
  ON public.notifications (user_id, is_read, created_at DESC);

-- Alternative index for app_accounts email lookup (login)
-- Supports account-login Edge Function
CREATE INDEX IF NOT EXISTS app_accounts_email_idx
  ON public.app_accounts (email);

-- Composite index for order_steps lookup by order_id + owner_id
-- Supports join with job_orders in RPC functions
CREATE INDEX IF NOT EXISTS order_steps_order_owner_idx
  ON public.order_steps (owner_id, order_id, sequence);

-- Index for proofs lookup by order_step_id
-- Supports RPC that includes proof status
CREATE INDEX IF NOT EXISTS proofs_order_step_idx
  ON public.proofs (order_step_id);

-- Index for staff_departments lookup by staff_id
-- Supports RPC joins
CREATE INDEX IF NOT EXISTS staff_departments_staff_idx
  ON public.staff_departments (staff_id);

-- ============================================================================
-- PART 2: RPC FUNCTIONS
-- ============================================================================

-- ----------------------------------------------------------------------------
-- get_staff_step_details(p_user_id)
-- Returns all step details for a staff member in a single query.
-- Replaces the multi-query pattern in fetchStaffDirectory().
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_staff_step_details(p_user_id uuid)
RETURNS TABLE (
  step_id uuid,
  order_id text,
  order_number text,
  department_id uuid,
  department_name text,
  sequence integer,
  status text,
  started_at timestamptz,
  completed_at timestamptz,
  note text,
  reject_reason text,
  is_parallel boolean,
  created_at timestamptz,
  updated_at timestamptz,
  -- Order/customer info
  customer_name text,
  customer_phone text,
  customer_email text,
  job_order_number text,
  product_type text,
  total_amount numeric,
  -- Proof status
  has_proof boolean,
  proof_count integer,
  proof_uploaded_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
BEGIN
  -- Get the shared workspace owner
  SELECT owner_id INTO v_owner_id
  FROM public.app_workspace_registry
  WHERE workspace_key = 'main';

  IF v_owner_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    os.id AS step_id,
    os.order_id,
    os.order_number,
    os.department_id,
    d.name AS department_name,
    os.sequence,
    os.status,
    os.started_at,
    os.completed_at,
    os.note,
    os.reject_reason,
    os.is_parallel,
    os.created_at,
    os.updated_at,
    -- Order/customer info from job_orders
    c.name AS customer_name,
    c.phone AS customer_phone,
    c.email AS customer_email,
    jo.job_order_number,
    jo.raw_data->>'productType' AS product_type,
    COALESCE(NULLIF(jo.raw_data->>'totalAmount', '')::numeric, 0) AS total_amount,
    -- Proof status
    EXISTS (
      SELECT 1 FROM public.proofs p
      WHERE p.order_step_id = os.id
    ) AS has_proof,
    (
      SELECT count(*) FROM public.proofs p
      WHERE p.order_step_id = os.id
    ) AS proof_count,
    (
      SELECT max(uploaded_at) FROM public.proofs p
      WHERE p.order_step_id = os.id
    ) AS proof_uploaded_at
  FROM public.order_steps os
  JOIN public.departments d ON d.id = os.department_id
  JOIN public.job_orders jo ON jo.owner_id = os.owner_id AND jo.raw_data->>'id' = os.order_id
  JOIN public.customers c ON c.owner_id = jo.owner_id AND c.job_order_number = jo.job_order_number
  WHERE os.owner_id = v_owner_id
    AND os.assigned_staff_id = p_user_id
    AND os.status IN ('Pending', 'In Progress', 'Needs Redo')
  ORDER BY os.sequence;
END;
$$;

REVOKE ALL ON FUNCTION public.get_staff_step_details(uuid) FROM PUBLIC, ANON;
GRANT EXECUTE ON FUNCTION public.get_staff_step_details(uuid) TO AUTHENTICATED;

-- ----------------------------------------------------------------------------
-- get_staff_dashboard(p_user_id)
-- Returns complete dashboard data for a staff member in one call.
-- Replaces multiple queries in fetchStaffWorkspaceData() and dashboard components.
-- Returns:
--   queue_counts: JSONB with counts by status
--   active_steps: JSONB array of active step summaries
--   notifications: JSONB array of recent notifications
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_staff_dashboard(p_user_id uuid)
RETURNS TABLE (
  queue_counts jsonb,
  active_steps jsonb,
  notifications jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
  v_department_ids uuid[];
BEGIN
  -- Get shared workspace owner
  SELECT owner_id INTO v_owner_id
  FROM public.app_workspace_registry
  WHERE workspace_key = 'main';

  IF v_owner_id IS NULL THEN
    RETURN QUERY SELECT
      '{}'::jsonb AS queue_counts,
      '[]'::jsonb AS active_steps,
      '[]'::jsonb AS notifications;
    RETURN;
  END IF;

  -- Get staff's department IDs
  SELECT array_agg(department_id) INTO v_department_ids
  FROM public.staff_departments
  WHERE staff_id = p_user_id AND department_id IS NOT NULL;

  -- Queue counts by status
  RETURN QUERY
  SELECT
    (
      SELECT jsonb_object_agg(status, cnt)
      FROM (
        SELECT status, count(*) AS cnt
        FROM public.order_steps
        WHERE owner_id = v_owner_id
          AND assigned_staff_id = p_user_id
          AND status IN ('Pending', 'In Progress', 'Needs Redo', 'Completed')
        GROUP BY status
      ) s
    ) AS queue_counts,

    -- Active steps summary (Pending, In Progress, Needs Redo)
    (
      SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.sequence), '[]'::jsonb)
      FROM (
        SELECT
          os.id AS step_id,
          os.order_id,
          os.order_number,
          os.department_id,
          d.name AS department_name,
          os.sequence,
          os.status,
          os.started_at,
          os.note,
          os.reject_reason,
          EXISTS (
            SELECT 1 FROM public.proofs p WHERE p.order_step_id = os.id
          ) AS has_proof
        FROM public.order_steps os
        JOIN public.departments d ON d.id = os.department_id
        WHERE os.owner_id = v_owner_id
          AND os.assigned_staff_id = p_user_id
          AND os.status IN ('Pending', 'In Progress', 'Needs Redo')
        ORDER BY os.sequence
      ) s
    ) AS active_steps,

    -- Recent notifications (unread first, then recent read, max 50)
    (
      SELECT COALESCE(jsonb_agg(to_jsonb(n) ORDER BY n.is_read, n.created_at DESC), '[]'::jsonb)
      FROM (
        SELECT
          id,
          message,
          order_id,
          order_step_id,
          is_read,
          created_at
        FROM public.notifications
        WHERE user_id = p_user_id
        ORDER BY is_read ASC, created_at DESC
        LIMIT 50
      ) n
    ) AS notifications;
END;
$$;

REVOKE ALL ON FUNCTION public.get_staff_dashboard(uuid) FROM PUBLIC, ANON;
GRANT EXECUTE ON FUNCTION public.get_staff_dashboard(uuid) TO AUTHENTICATED;

-- ----------------------------------------------------------------------------
-- get_secretary_workspace_data(p_user_id)
-- Returns secretary dashboard data in a single query.
-- Replaces multi-query pattern in secretary dashboard.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_secretary_workspace_data(p_user_id uuid)
RETURNS TABLE (
  workspace jsonb,
  pending_approvals jsonb,
  overdue_steps jsonb,
  recent_notifications jsonb,
  department_summary jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
  v_is_manager boolean;
BEGIN
  -- Get shared workspace owner (secretary uses shared workspace)
  SELECT owner_id INTO v_owner_id
  FROM public.app_workspace_registry
  WHERE workspace_key = 'main';

  IF v_owner_id IS NULL THEN
    RETURN QUERY SELECT
      '{}'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb;
    RETURN;
  END IF;

  -- Check if user is a manager (admin/secretary)
  SELECT public.is_app_manager() INTO v_is_manager;

  -- Workspace info
  RETURN QUERY
  SELECT
    (
      SELECT to_jsonb(aw)
      FROM public.app_workspaces aw
      WHERE aw.owner_id = (
        SELECT owner_id FROM public.app_workspace_registry WHERE workspace_key = 'main' LIMIT 1
      )
    ) AS workspace,

    -- Pending approvals (steps with status 'Needs Redo' or awaiting proof)
    (
      SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.sequence), '[]'::jsonb)
      FROM (
        SELECT
          os.id AS step_id,
          os.order_id,
          os.order_number,
          os.department_id,
          d.name AS department_name,
          os.sequence,
          os.status,
          os.assigned_staff_id,
          sp.display_name AS staff_name,
          os.note,
          os.reject_reason,
          os.updated_at,
          jo.job_order_number,
          c.name AS customer_name
        FROM public.order_steps os
        JOIN public.departments d ON d.id = os.department_id
        JOIN public.job_orders jo ON jo.owner_id = os.owner_id AND jo.raw_data->>'id' = os.order_id
        JOIN public.customers c ON c.owner_id = jo.owner_id AND c.job_order_number = jo.job_order_number
        LEFT JOIN public.staff_profiles sp ON sp.user_id = os.assigned_staff_id
        WHERE os.owner_id = v_owner_id
          AND os.status IN ('Needs Redo', 'In Progress')
        ORDER BY os.updated_at DESC
        LIMIT 100
      ) s
    ) AS pending_approvals,

    -- Overdue steps (In Progress > 24h without update)
    (
      SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.started_at), '[]'::jsonb)
      FROM (
        SELECT
          os.id AS step_id,
          os.order_id,
          os.order_number,
          os.department_id,
          d.name AS department_name,
          os.sequence,
          os.status,
          os.assigned_staff_id,
          sp.display_name AS staff_name,
          os.started_at,
          os.updated_at,
          EXTRACT(EPOCH FROM (now() - os.updated_at))/3600 AS hours_overdue,
          jo.job_order_number,
          c.name AS customer_name
        FROM public.order_steps os
        JOIN public.departments d ON d.id = os.department_id
        JOIN public.job_orders jo ON jo.owner_id = os.owner_id AND jo.raw_data->>'id' = os.order_id
        JOIN public.customers c ON c.owner_id = jo.owner_id AND c.job_order_number = jo.job_order_number
        LEFT JOIN public.staff_profiles sp ON sp.user_id = os.assigned_staff_id
        WHERE os.owner_id = v_owner_id
          AND os.status = 'In Progress'
          AND os.updated_at < now() - interval '24 hours'
        ORDER BY os.updated_at
        LIMIT 50
      ) s
    ) AS overdue_steps,

    -- Recent notifications for secretary (from admin notifications table)
    (
      SELECT COALESCE(jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC), '[]'::jsonb)
      FROM (
        SELECT
          id,
          message,
          order_id,
          order_step_id,
          is_read,
          created_at
        FROM public.notifications
        WHERE owner_id = v_owner_id
          AND (user_id = p_user_id OR public.is_app_manager())
        ORDER BY created_at DESC
        LIMIT 50
      ) n
    ) AS recent_notifications,

    -- Department workload summary
    (
      SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.sort_order), '[]'::jsonb)
      FROM (
        SELECT
          d.id AS department_id,
          d.name AS department_name,
          d.sort_order,
          COUNT(os.id) FILTER (WHERE os.status = 'Pending') AS pending_count,
          COUNT(os.id) FILTER (WHERE os.status = 'In Progress') AS in_progress_count,
          COUNT(os.id) FILTER (WHERE os.status = 'Needs Redo') AS needs_redo_count,
          COUNT(os.id) FILTER (WHERE os.status = 'Completed') AS completed_count,
          sp.display_name AS assigned_staff_name
        FROM public.departments d
        LEFT JOIN public.order_steps os ON os.department_id = d.id AND os.owner_id = v_owner_id
        LEFT JOIN public.staff_departments sd ON sd.department_id = d.id
        LEFT JOIN public.staff_profiles sp ON sp.user_id = sd.staff_id AND sp.is_active
        WHERE d.is_active
        GROUP BY d.id, d.name, d.sort_order, sp.display_name
      ) d
    ) AS department_summary;
END;
$$;

REVOKE ALL ON FUNCTION public.get_secretary_workspace_data(uuid) FROM PUBLIC, ANON;
GRANT EXECUTE ON FUNCTION public.get_secretary_workspace_data(uuid) TO AUTHENTICATED;

-- ----------------------------------------------------------------------------
-- get_admin_dashboard_data(p_user_id)
-- Returns admin dashboard data in a single query.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_dashboard_data(p_user_id uuid)
RETURNS TABLE (
  staff_summary jsonb,
  order_summary jsonb,
  department_workload jsonb,
  recent_notifications jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
BEGIN
  -- Admin must be a manager
  IF NOT public.is_app_manager() THEN
    RETURN QUERY SELECT '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, '[]'::jsonb;
    RETURN;
  END IF;

  -- Get shared workspace owner
  SELECT owner_id INTO v_owner_id
  FROM public.app_workspace_registry
  WHERE workspace_key = 'main';

  IF v_owner_id IS NULL THEN
    RETURN QUERY SELECT '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, '[]'::jsonb;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    -- Staff summary
    (
      SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
      FROM (
        SELECT
          sp.user_id,
          sp.display_name,
          sp.email,
          sp.is_active,
          sp.created_at,
          COALESCE(array_agg(d.name) FILTER (WHERE d.name IS NOT NULL), '{}') AS departments,
          COUNT(os.id) FILTER (WHERE os.status IN ('Pending', 'In Progress', 'Needs Redo')) AS active_steps
        FROM public.staff_profiles sp
        LEFT JOIN public.staff_departments sd ON sd.staff_id = sp.user_id
        LEFT JOIN public.departments d ON d.id = sd.department_id
        LEFT JOIN public.order_steps os ON os.assigned_staff_id = sp.user_id AND os.owner_id = v_owner_id
        WHERE sp.is_active
        GROUP BY sp.user_id, sp.display_name, sp.email, sp.is_active, sp.created_at
      ) s
    ) AS staff_summary,

    -- Order summary
    (
      SELECT jsonb_build_object(
        'total', total_cnt,
        'in_progress', in_progress_cnt,
        'completed', completed_cnt,
        'cancelled', cancelled_cnt
      )
      FROM (
        SELECT
          COUNT(*) AS total_cnt,
          COUNT(*) FILTER (WHERE status = 'In Progress') AS in_progress_cnt,
          COUNT(*) FILTER (WHERE status = 'Completed') AS completed_cnt,
          COUNT(*) FILTER (WHERE status = 'Cancelled') AS cancelled_cnt
        FROM public.job_orders
        WHERE owner_id = v_owner_id
      ) o
    ) AS order_summary,

    -- Department workload
    (
      SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.sort_order), '[]'::jsonb)
      FROM (
        SELECT
          d.id AS department_id,
          d.name AS department_name,
          d.sort_order,
          COUNT(os.id) FILTER (WHERE os.status = 'Pending') AS pending_count,
          COUNT(os.id) FILTER (WHERE os.status = 'In Progress') AS in_progress_count,
          COUNT(os.id) FILTER (WHERE os.status = 'Needs Redo') AS needs_redo_count,
          COUNT(os.id) FILTER (WHERE os.status = 'Completed') AS completed_count,
          AVG(EXTRACT(EPOCH FROM (os.completed_at - os.started_at))/3600) FILTER (WHERE os.status = 'Completed' AND os.started_at IS NOT NULL AND os.completed_at IS NOT NULL) AS avg_completion_hours
        FROM public.departments d
        LEFT JOIN public.order_steps os ON os.department_id = d.id AND os.owner_id = v_owner_id
        WHERE d.is_active
        GROUP BY d.id, d.name, d.sort_order
      ) d
    ) AS department_workload,

    -- Recent admin notifications
    (
      SELECT COALESCE(jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC), '[]'::jsonb)
      FROM (
        SELECT
          id,
          message,
          order_id,
          order_step_id,
          is_read,
          created_at
        FROM public.notifications
        WHERE owner_id = v_owner_id
          AND user_id = p_user_id
        ORDER BY created_at DESC
        LIMIT 50
      ) n
    ) AS recent_notifications;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_dashboard_data(uuid) FROM PUBLIC, ANON;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard_data(uuid) TO AUTHENTICATED;

-- ============================================================================
-- PART 3: POSTGREST SCHEMA RELOAD
-- ============================================================================

-- Notify PostgREST to reload schema so new RPCs are available immediately
NOTIFY pgrst, 'reload schema';