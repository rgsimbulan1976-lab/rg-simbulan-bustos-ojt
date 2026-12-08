-- Run after 016_auto_advance_staff_order_steps.sql.
-- Staff must claim a pending step from My Queue before it appears in Job Orders.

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
  if auth.uid() is null
    or not exists (
      select 1
      from public.staff_profiles
      where user_id = auth.uid()
        and is_active
    )
  then
    raise exception 'An active staff account is required to accept a production step.'
      using errcode = '42501';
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

  if not exists (
    select 1
    from public.staff_departments
    where staff_id = auth.uid()
      and department_id = step_row.department_id
  ) then
    raise exception 'You are not assigned to this department.'
      using errcode = '42501';
  end if;

  if step_row.assigned_staff_id is not null then
    if step_row.assigned_staff_id = auth.uid() then
      return;
    end if;
    raise exception 'This step has already been accepted by another staff member.'
      using errcode = '23514';
  end if;

  if step_row.status <> 'Pending' then
    raise exception 'Only pending production steps can be accepted.'
      using errcode = '23514';
  end if;

  if not step_row.is_parallel and exists (
    select 1
    from public.order_steps as previous_step
    where previous_step.owner_id = step_row.owner_id
      and previous_step.order_id = step_row.order_id
      and previous_step.sequence < step_row.sequence
      and (
        previous_step.status <> 'Completed'
        or previous_step.approved_at is null
      )
  ) then
    raise exception 'The previous production step must be completed and approved first.'
      using errcode = '23514';
  end if;

  update public.order_steps
  set assigned_staff_id = auth.uid(),
      updated_at = now()
  where id = step_row.id;

  select name into department_name
  from public.departments
  where id = step_row.department_id;

  insert into public.activity_log (
    owner_id, user_id, order_id, order_step_id, action, details
  ) values (
    step_row.owner_id,
    auth.uid(),
    step_row.order_id,
    step_row.id,
    'step_accepted',
    jsonb_build_object(
      'department', coalesce(department_name, 'Production'),
      'order_number', step_row.order_number
    )
  );
end;
$$;

revoke all on function public.accept_order_step(uuid) from public, anon;
grant execute on function public.accept_order_step(uuid) to authenticated;

notify pgrst, 'reload schema';
