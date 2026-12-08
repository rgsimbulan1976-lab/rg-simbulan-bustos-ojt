-- Run after 015_sync_staff_order_steps.sql.
-- Completing a step clears its approval gate and makes the next route step available.

create or replace function public.complete_order_step(p_step_id uuid, p_note text default '')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  step_row public.order_steps%rowtype;
  department_name text;
  staff_name text;
  next_sequence integer;
begin
  if auth.uid() is null
    or not exists (
      select 1
      from public.staff_profiles
      where user_id = auth.uid()
        and is_active
    )
  then
    raise exception 'An active staff account is required to complete a production step.'
      using errcode = '42501';
  end if;

  if length(coalesce(p_note, '')) > 2000 then
    raise exception 'The step note must be 2000 characters or fewer.'
      using errcode = '22023';
  end if;

  select *
    into step_row
  from public.order_steps
  where id = p_step_id
    and owner_id = public.current_app_workspace_owner_id()
  for update;

  if not found then
    raise exception 'This production step is not available in your workspace.'
      using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(step_row.owner_id::text || ':' || step_row.order_id, 0)
  );

  if not exists (
    select 1
    from public.staff_departments
    where staff_id = auth.uid()
      and department_id = step_row.department_id
  ) then
    raise exception 'You are not assigned to this department.'
      using errcode = '42501';
  end if;

  if step_row.assigned_staff_id is distinct from auth.uid() then
    raise exception 'Only the staff member assigned to this step can complete it.'
      using errcode = '42501';
  end if;

  if step_row.status <> 'In Progress' or step_row.started_at is null then
    raise exception 'Start this production step before completing it.'
      using errcode = '23514';
  end if;

  if not exists (
    select 1
    from public.proofs
    where owner_id = step_row.owner_id
      and order_step_id = step_row.id
      and uploaded_at >= step_row.started_at
  ) then
    raise exception 'Upload at least one proof photo from this work session before completing the step.'
      using errcode = '23514';
  end if;

  update public.order_steps
  set status = 'Completed',
      completed_at = now(),
      completed_by = auth.uid(),
      approved_at = now(),
      note = coalesce(p_note, ''),
      updated_at = now()
  where id = step_row.id;

  if not exists (
    select 1
    from public.order_steps as same_sequence
    where same_sequence.owner_id = step_row.owner_id
      and same_sequence.order_id = step_row.order_id
      and same_sequence.sequence = step_row.sequence
      and same_sequence.status <> 'Completed'
  ) then
    select min(sequence)
      into next_sequence
    from public.order_steps
    where owner_id = step_row.owner_id
      and order_id = step_row.order_id
      and sequence > step_row.sequence
      and status <> 'Completed';

    if next_sequence is not null then
      update public.order_steps
      set status = 'Pending',
          updated_at = now()
      where owner_id = step_row.owner_id
        and order_id = step_row.order_id
        and sequence = next_sequence
        and status = 'Locked';
    end if;
  end if;

  select name into department_name
  from public.departments
  where id = step_row.department_id;

  select display_name into staff_name
  from public.staff_profiles
  where user_id = auth.uid();

  insert into public.activity_log (
    owner_id, user_id, order_id, order_step_id, action, details
  ) values (
    step_row.owner_id,
    auth.uid(),
    step_row.order_id,
    step_row.id,
    'step_completed',
    jsonb_build_object(
      'department', coalesce(department_name, 'Production'),
      'order_number', step_row.order_number,
      'note', coalesce(p_note, '')
    )
  );

  insert into public.notifications (
    owner_id, user_id, message, order_id, order_step_id
  ) values (
    step_row.owner_id,
    step_row.owner_id,
    format(
      '%s completed %s for %s. %s',
      coalesce(staff_name, 'Staff'),
      coalesce(department_name, 'a production step'),
      coalesce(nullif(step_row.order_number, ''), step_row.order_id),
      case
        when next_sequence is null then 'The production route is complete.'
        else 'The next department can now start.'
      end
    ),
    step_row.order_id,
    step_row.id
  );
end;
$$;

revoke all on function public.complete_order_step(uuid, text) from public, anon;
grant execute on function public.complete_order_step(uuid, text) to authenticated;

update public.order_steps
set approved_at = coalesce(completed_at, updated_at, now())
where status = 'Completed'
  and approved_at is null;

with order_frontier as (
  select owner_id, order_id, min(sequence) as sequence
  from public.order_steps
  where status <> 'Completed'
  group by owner_id, order_id
)
update public.order_steps as step
set status = 'Pending',
    updated_at = now()
from order_frontier
where step.owner_id = order_frontier.owner_id
  and step.order_id = order_frontier.order_id
  and step.sequence = order_frontier.sequence
  and step.status = 'Locked';

notify pgrst, 'reload schema';
