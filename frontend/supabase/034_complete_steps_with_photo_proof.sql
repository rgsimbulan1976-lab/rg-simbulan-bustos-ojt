-- A photo-backed completion releases the next production step without manager review.

create or replace function public.start_order_step(p_step_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  step_row public.order_steps%rowtype;
  department_name text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.staff_profiles where user_id = auth.uid() and is_active
  ) then
    raise exception 'An active staff account is required to start a production step.'
      using errcode = '42501';
  end if;

  select * into step_row
  from public.order_steps
  where id = p_step_id and owner_id = public.current_app_workspace_owner_id()
  for update;
  if not found then
    raise exception 'This production step is not available in your workspace.'
      using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(step_row.owner_id::text || ':' || step_row.order_id, 0)
  );
  if not exists (
    select 1 from public.staff_departments
    where staff_id = auth.uid() and department_id = step_row.department_id
  ) then
    raise exception 'You are not assigned to this department.' using errcode = '42501';
  end if;
  if step_row.assigned_staff_id is not null and step_row.assigned_staff_id <> auth.uid() then
    raise exception 'This step is assigned to another staff member.' using errcode = '42501';
  end if;
  if step_row.status not in ('Pending', 'Needs Redo') then
    raise exception 'Only Pending or Needs Redo steps can be started.' using errcode = '23514';
  end if;
  if not step_row.is_parallel and exists (
    select 1 from public.order_steps as previous_step
    where previous_step.owner_id = step_row.owner_id
      and previous_step.order_id = step_row.order_id
      and previous_step.sequence < step_row.sequence
      and previous_step.status <> 'Completed'
  ) then
    raise exception 'The previous production step must be completed first.'
      using errcode = '23514';
  end if;

  update public.order_steps
  set status = 'In Progress',
      assigned_staff_id = auth.uid(),
      started_at = now(),
      started_by = auth.uid(),
      completed_at = null,
      completed_by = null,
      approved_at = null,
      approved_by = null,
      reviewed_at = null,
      reviewed_by = null,
      review_outcome = null,
      updated_at = now()
  where id = step_row.id;

  select name into department_name from public.departments where id = step_row.department_id;
  insert into public.activity_log (owner_id, user_id, order_id, order_step_id, action, details)
  values (
    step_row.owner_id, auth.uid(), step_row.order_id, step_row.id, 'step_started',
    jsonb_build_object(
      'department', coalesce(department_name, 'Production'),
      'order_number', step_row.order_number
    )
  );
  insert into public.notifications (owner_id, user_id, message, order_id, order_step_id)
  values (
    step_row.owner_id, step_row.owner_id,
    format('%s started %s for %s.',
      (select display_name from public.staff_profiles where user_id = auth.uid()),
      coalesce(department_name, 'a production step'),
      coalesce(nullif(step_row.order_number, ''), step_row.order_id)),
    step_row.order_id, step_row.id
  );
end;
$$;

create or replace function public.accept_order_step(p_step_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  step_row public.order_steps%rowtype;
  department_name text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.staff_profiles where user_id = auth.uid() and is_active
  ) then
    raise exception 'An active staff account is required to accept a production step.'
      using errcode = '42501';
  end if;

  select * into step_row
  from public.order_steps
  where id = p_step_id and owner_id = public.current_app_workspace_owner_id()
  for update;
  if not found then
    raise exception 'This production step is not available in your workspace.'
      using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended(step_row.owner_id::text || ':' || step_row.order_id, 0)
  );

  if not exists (
    select 1 from public.staff_departments
    where staff_id = auth.uid() and department_id = step_row.department_id
  ) then
    raise exception 'You are not assigned to this department.' using errcode = '42501';
  end if;
  if step_row.assigned_staff_id is not null then
    if step_row.assigned_staff_id = auth.uid() then return; end if;
    raise exception 'This step has already been accepted by another staff member.'
      using errcode = '23514';
  end if;
  if step_row.status <> 'Pending' then
    raise exception 'Only pending production steps can be accepted.' using errcode = '23514';
  end if;
  if not step_row.is_parallel and exists (
    select 1 from public.order_steps as previous_step
    where previous_step.owner_id = step_row.owner_id
      and previous_step.order_id = step_row.order_id
      and previous_step.sequence < step_row.sequence
      and previous_step.status <> 'Completed'
  ) then
    raise exception 'The previous production step must be completed first.'
      using errcode = '23514';
  end if;

  update public.order_steps
  set assigned_staff_id = auth.uid(), updated_at = now()
  where id = step_row.id;

  select name into department_name from public.departments where id = step_row.department_id;
  insert into public.activity_log (owner_id, user_id, order_id, order_step_id, action, details)
  values (
    step_row.owner_id, auth.uid(), step_row.order_id, step_row.id, 'step_accepted',
    jsonb_build_object(
      'department', coalesce(department_name, 'Production'),
      'order_number', step_row.order_number
    )
  );
end;
$$;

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
  if auth.uid() is null or not exists (
    select 1 from public.staff_profiles where user_id = auth.uid() and is_active
  ) then
    raise exception 'An active staff account is required to complete a production step.'
      using errcode = '42501';
  end if;

  select * into step_row
  from public.order_steps
  where id = p_step_id and owner_id = public.current_app_workspace_owner_id()
  for update;
  if not found then
    raise exception 'This production step is not available in your workspace.'
      using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended(step_row.owner_id::text || ':' || step_row.order_id, 0)
  );

  if not exists (
    select 1 from public.staff_departments
    where staff_id = auth.uid() and department_id = step_row.department_id
  ) then
    raise exception 'You are not assigned to this department.' using errcode = '42501';
  end if;
  if step_row.assigned_staff_id is distinct from auth.uid() then
    raise exception 'Only the staff member assigned to this step can complete it.'
      using errcode = '42501';
  end if;
  if step_row.status <> 'In Progress' or step_row.started_at is null then
    raise exception 'Start this production step before completing it.' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.proofs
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
      approved_at = null,
      approved_by = null,
      reviewed_at = null,
      reviewed_by = null,
      review_outcome = null,
      updated_at = now()
  where id = step_row.id;

  if exists (
    select 1 from public.order_steps
    where owner_id = step_row.owner_id
      and order_id = step_row.order_id
      and sequence = step_row.sequence
      and status <> 'Completed'
  ) then
    next_sequence := null;
  else
    select min(sequence) into next_sequence
    from public.order_steps
    where owner_id = step_row.owner_id
      and order_id = step_row.order_id
      and sequence > step_row.sequence
      and status <> 'Completed';
  end if;

  select name into department_name from public.departments where id = step_row.department_id;
  select display_name into staff_name from public.staff_profiles where user_id = auth.uid();

  insert into public.activity_log (owner_id, user_id, order_id, order_step_id, action, details)
  values (
    step_row.owner_id, auth.uid(), step_row.order_id, step_row.id, 'step_completed',
    jsonb_build_object(
      'department', coalesce(department_name, 'Production'),
      'order_number', step_row.order_number,
      'assigned_staff_id', auth.uid()
    )
  );
  insert into public.notifications (owner_id, user_id, message, order_id, order_step_id)
  values (
    step_row.owner_id, step_row.owner_id,
    format('%s completed %s for %s. %s',
      coalesce(staff_name, 'Staff'),
      coalesce(department_name, 'a production step'),
      coalesce(nullif(step_row.order_number, ''), step_row.order_id),
      case when next_sequence is null
        then 'The production route is complete.'
        else 'The next department can now start.'
      end),
    step_row.order_id, step_row.id
  );
end;
$$;

create or replace function public.notify_staff_of_order_activity()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  assigned_staff uuid;
  department_name text;
  step_created_at timestamptz;
  activity_message text;
begin
  if new.order_step_id is null then return new; end if;

  select step.assigned_staff_id, department.name, step.created_at
  into assigned_staff, department_name, step_created_at
  from public.order_steps as step
  left join public.departments as department on department.id = step.department_id
  where step.id = new.order_step_id and step.owner_id = new.owner_id;
  if assigned_staff is null then return new; end if;
  if new.action = 'step_became_pending' and step_created_at = new.created_at then
    return new;
  end if;

  activity_message := case new.action
    when 'step_became_pending' then 'Job Order step is ready'
    when 'step_approved' then 'Job Order approved'
    when 'step_rejected' then 'Job Order sent back for redo'
    when 'step_completed' then 'Job Order step completed'
    when 'step_submitted_for_review' then 'Job Order update submitted'
    when 'step_started' then 'Job Order work started'
    when 'step_paused' then 'Job Order work paused'
    when 'step_resumed' then 'Job Order work resumed'
    else 'Job Order status changed'
  end;

  insert into public.notifications (owner_id, user_id, message, order_id, order_step_id)
  values (
    new.owner_id,
    assigned_staff,
    format(
      '%s: %s · %s.',
      activity_message,
      coalesce(nullif(new.details->>'order_number', ''), new.order_id),
      coalesce(new.details->>'department', department_name, 'Production')
    ),
    new.order_id,
    new.order_step_id
  );
  return new;
end;
$$;

revoke all on function public.approve_order_step(uuid) from public, anon, authenticated;
revoke all on function public.reject_order_step(uuid, text) from public, anon, authenticated;
revoke all on function public.start_order_step(uuid) from public, anon;
revoke all on function public.accept_order_step(uuid) from public, anon;
revoke all on function public.complete_order_step(uuid, text) from public, anon;
grant execute on function public.start_order_step(uuid) to authenticated;
grant execute on function public.accept_order_step(uuid) to authenticated;
grant execute on function public.complete_order_step(uuid, text) to authenticated;

notify pgrst, 'reload schema';
