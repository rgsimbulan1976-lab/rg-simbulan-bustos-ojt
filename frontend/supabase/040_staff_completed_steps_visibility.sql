-- Migration 040: Allow staff to read their own completed steps
-- The previous "Staff read their department steps" policy only allows access
-- to steps where the staff member is currently assigned to that department.
-- Once a step is completed, the staff may no longer hold that department,
-- making completed steps invisible in fetchStaffWorkspaceData().
-- This migration replaces the policy to also allow reading steps that were
-- directly assigned to the authenticated staff member (assigned_staff_id = auth.uid()),
-- regardless of current department assignment.

drop policy if exists "Staff read their department steps" on public.order_steps;
drop policy if exists "Staff read assigned and department steps" on public.order_steps;

create policy "Staff read assigned and department steps"
  on public.order_steps
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and (
      -- Staff can always see steps assigned directly to them (including completed)
      assigned_staff_id = auth.uid()
      or
      -- Staff can also see unassigned/locked steps in their current departments
      (
        (assigned_staff_id is null)
        and exists (
          select 1
          from public.staff_profiles as profile
          join public.staff_departments as assignment
            on assignment.staff_id = profile.user_id
          where profile.user_id = auth.uid()
            and profile.is_active
            and assignment.department_id = order_steps.department_id
        )
      )
    )
  );

-- Also update get_staff_dashboard to include completed steps in the response
-- so the JSONB branch in fetchStaffWorkspaceData() can build full order history.
-- Must drop first because we are adding a new OUT column (completed_steps).
DROP FUNCTION IF EXISTS public.get_staff_dashboard(uuid);

CREATE OR REPLACE FUNCTION public.get_staff_dashboard(p_user_id uuid)
RETURNS TABLE (
  queue_counts jsonb,
  active_steps jsonb,
  completed_steps jsonb,
  notifications jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
BEGIN
  SELECT owner_id INTO v_owner_id
  FROM public.app_workspace_registry
  WHERE workspace_key = 'main';

  IF v_owner_id IS NULL THEN
    RETURN QUERY SELECT
      '{}'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    -- Queue counts by status
    (
      SELECT COALESCE(jsonb_object_agg(status, cnt), '{}'::jsonb)
      FROM (
        SELECT status, count(*) AS cnt
        FROM public.order_steps
        WHERE owner_id = v_owner_id
          AND assigned_staff_id = p_user_id
          AND status IN ('Pending', 'In Progress', 'Needs Redo', 'Completed')
        GROUP BY status
      ) s
    ) AS queue_counts,

    -- Active steps (Pending, In Progress, Needs Redo)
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
          os.completed_at,
          os.paused_at,
          os.pause_reason,
          os.reject_reason,
          os.is_parallel,
          jo.customer_name,
          jo.due_date,
          jo.priority,
          jo.status AS order_status
        FROM public.order_steps os
        JOIN public.departments d ON d.id = os.department_id
        JOIN public.job_orders jo ON jo.owner_id = os.owner_id
          AND jo.raw_data->>'id' = os.order_id
        WHERE os.owner_id = v_owner_id
          AND os.assigned_staff_id = p_user_id
          AND os.status IN ('Pending', 'In Progress', 'Needs Redo')
        ORDER BY os.sequence
      ) s
    ) AS active_steps,

    -- Completed steps (last 100, most recent first)
    (
      SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.completed_at DESC), '[]'::jsonb)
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
          os.completed_at,
          os.paused_at,
          os.pause_reason,
          os.reject_reason,
          os.is_parallel,
          jo.customer_name,
          jo.due_date,
          jo.priority,
          jo.status AS order_status
        FROM public.order_steps os
        JOIN public.departments d ON d.id = os.department_id
        JOIN public.job_orders jo ON jo.owner_id = os.owner_id
          AND jo.raw_data->>'id' = os.order_id
        WHERE os.owner_id = v_owner_id
          AND os.assigned_staff_id = p_user_id
          AND os.status = 'Completed'
        ORDER BY os.completed_at DESC
        LIMIT 100
      ) s
    ) AS completed_steps,

    -- Recent notifications (unread first, then recent, max 50)
    (
      SELECT COALESCE(jsonb_agg(to_jsonb(n) ORDER BY n.is_read, n.created_at DESC), '[]'::jsonb)
      FROM (
        SELECT id, message, order_id, order_step_id, is_read, created_at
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
