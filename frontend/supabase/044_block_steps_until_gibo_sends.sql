-- Migration 044: Block order_steps creation until GIBO sends the BOM to Secretary.
-- Modifies ensure_staff_order_steps() to skip creating steps for a JO
-- unless jo_ivmsc_status.gibo_status = 'sent_to_secretary'.
-- JOs that have no row in jo_ivmsc_status are also skipped (waiting for GIBO).
-- Existing completed steps are never touched.

create or replace function public.ensure_staff_order_steps(
  p_owner_id uuid,
  p_workspace jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_owner_id is null then
    return;
  end if;

  -- Validate that every department in the routes exists and is active
  if exists (
    select 1
    from jsonb_array_elements(
      case
        when jsonb_typeof(p_workspace->'orders') = 'array' then p_workspace->'orders'
        else '[]'::jsonb
      end
    ) as order_data(value)
    cross join lateral jsonb_array_elements_text(
      case
        when jsonb_typeof(order_data.value->'assignedDepartments') = 'array'
          then order_data.value->'assignedDepartments'
        else '[]'::jsonb
      end
    ) as route(department_name)
    where nullif(order_data.value->>'id', '') is not null
      and not coalesce((order_data.value->>'isDraft')::boolean, false)
      and not coalesce((order_data.value->>'status') = 'Cancelled', false)
      and not exists (
        select 1
        from public.departments as department
        where department.is_active
          and lower(btrim(department.name)) = lower(btrim(route.department_name))
      )
  ) then
    raise exception 'A Job Order route contains a department that is missing or inactive in the Staff departments list.';
  end if;

  with order_rows as (
    select
      p_owner_id as owner_id,
      order_data.value as order_data,
      nullif(btrim(order_data.value->>'id'), '') as order_id,
      coalesce(order_data.value->>'number', '') as order_number,
      lower(btrim(coalesce(order_data.value->>'currentDepartment', ''))) as current_department,
      coalesce(order_data.value->>'status', 'New') as order_status
    from jsonb_array_elements(
      case
        when jsonb_typeof(p_workspace->'orders') = 'array' then p_workspace->'orders'
        else '[]'::jsonb
      end
    ) as order_data(value)
    where nullif(btrim(order_data.value->>'id'), '') is not null
      and not coalesce((order_data.value->>'isDraft')::boolean, false)
      and coalesce(order_data.value->>'status', 'New') <> 'Cancelled'
      -- ── KEY CHANGE ──────────────────────────────────────────────────────────
      -- Only create steps for JOs that GIBO has sent back to the Secretary.
      -- If no row exists in jo_ivmsc_status (JO not yet sent to GIBO or GIBO
      -- has not completed) we skip the entire JO.
      and exists (
        select 1
        from public.jo_ivmsc_status jis
        where jis.jo_number = coalesce(order_data.value->>'number', '')
          and jis.gibo_status = 'sent_to_secretary'
      )
      -- ────────────────────────────────────────────────────────────────────────
  ),
  route_rows as (
    select
      order_rows.*,
      department.id as department_id,
      route.ordinality::integer as sequence,
      lower(btrim(department.name)) = order_rows.current_department as is_current,
      order_rows.order_status = 'Completed'
        or exists (
          select 1
          from jsonb_array_elements_text(
            case
              when jsonb_typeof(order_rows.order_data->'completedDepartments') = 'array'
                then order_rows.order_data->'completedDepartments'
              else '[]'::jsonb
            end
          ) as completed(department_name)
          where lower(btrim(completed.department_name)) = lower(btrim(department.name))
        ) as is_completed
    from order_rows
    cross join lateral jsonb_array_elements_text(
      case
        when jsonb_typeof(order_rows.order_data->'assignedDepartments') = 'array'
          then order_rows.order_data->'assignedDepartments'
        else '[]'::jsonb
      end
    ) with ordinality as route(department_name, ordinality)
    join public.departments as department
      on department.is_active
      and lower(btrim(department.name)) = lower(btrim(route.department_name))
  ),
  positioned_rows as (
    select
      route_rows.*,
      min(sequence) filter (where is_current) over (partition by owner_id, order_id) as current_sequence,
      min(sequence) filter (where not is_completed) over (partition by owner_id, order_id) as first_open_sequence,
      coalesce(bool_or(is_current and is_completed) over (partition by owner_id, order_id), false) as current_is_completed
    from route_rows
  ),
  steps_to_insert as (
    select
      owner_id,
      order_id,
      order_number,
      department_id,
      sequence,
      case
        when is_completed or (current_sequence is not null and sequence < current_sequence)
          then 'Completed'
        when current_sequence = sequence and not is_completed
          then 'Pending'
        when (current_sequence is null or current_is_completed)
          and sequence = first_open_sequence
          then 'Pending'
        else 'Locked'
      end as step_status
    from positioned_rows
  )
  insert into public.order_steps (
    owner_id,
    order_id,
    order_number,
    department_id,
    sequence,
    status,
    completed_at,
    approved_at
  )
  select
    owner_id,
    order_id,
    order_number,
    department_id,
    sequence,
    step_status,
    case when step_status = 'Completed' then now() end,
    case when step_status = 'Completed' then now() end
  from steps_to_insert
  on conflict (owner_id, order_id, sequence, department_id) do nothing;
end;
$$;

revoke all on function public.ensure_staff_order_steps(uuid, jsonb) from public, anon, authenticated;

notify pgrst, 'reload schema';
