-- Run after 009_staff_workflow.sql.
-- Adds authenticated, server-validated actions for staff production steps.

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
  if auth.uid() is null
    or not exists (
      select 1
      from public.staff_profiles
      where user_id = auth.uid()
        and is_active
    )
  then
    raise exception 'An active staff account is required to start a production step.'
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

  if step_row.assigned_staff_id is not null and step_row.assigned_staff_id <> auth.uid() then
    raise exception 'This step is assigned to another staff member.'
      using errcode = '42501';
  end if;

  if step_row.status not in ('Pending', 'Needs Redo') then
    raise exception 'Only Pending or Needs Redo steps can be started.'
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
  set status = 'In Progress',
      assigned_staff_id = auth.uid(),
      started_at = now(),
      started_by = auth.uid(),
      completed_at = null,
      completed_by = null,
      approved_at = null,
      approved_by = null,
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
    'step_started',
    jsonb_build_object(
      'department', coalesce(department_name, 'Production'),
      'order_number', step_row.order_number
    )
  );

  insert into public.notifications (
    owner_id, user_id, message, order_id, order_step_id
  ) values (
    step_row.owner_id,
    step_row.owner_id,
    format(
      '%s started %s for %s.',
      (select display_name from public.staff_profiles where user_id = auth.uid()),
      coalesce(department_name, 'a production step'),
      coalesce(nullif(step_row.order_number, ''), step_row.order_id)
    ),
    step_row.order_id,
    step_row.id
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
      note = coalesce(p_note, ''),
      updated_at = now()
  where id = step_row.id;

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
      '%s completed %s for %s. Proof is waiting for review.',
      coalesce(staff_name, 'Staff'),
      coalesce(department_name, 'a production step'),
      coalesce(nullif(step_row.order_number, ''), step_row.order_id)
    ),
    step_row.order_id,
    step_row.id
  );
end;
$$;

create or replace function public.log_staff_proof_upload()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  step_row public.order_steps%rowtype;
begin
  select *
    into step_row
  from public.order_steps
  where id = new.order_step_id
    and owner_id = new.owner_id;

  if not found then
    raise exception 'The uploaded proof is not linked to a valid production step.'
      using errcode = '23503';
  end if;

  insert into public.activity_log (
    owner_id, user_id, order_id, order_step_id, action, details
  ) values (
    new.owner_id,
    new.uploaded_by,
    step_row.order_id,
    step_row.id,
    'proof_uploaded',
    jsonb_build_object(
      'proof_id', new.id,
      'department_id', step_row.department_id,
      'note', new.note
    )
  );

  return new;
end;
$$;

revoke all on function public.start_order_step(uuid) from public, anon;
revoke all on function public.complete_order_step(uuid, text) from public, anon;
revoke all on function public.log_staff_proof_upload() from public, anon;
grant execute on function public.start_order_step(uuid) to authenticated;
grant execute on function public.complete_order_step(uuid, text) to authenticated;

drop trigger if exists staff_proof_upload_activity on public.proofs;
create trigger staff_proof_upload_activity
  after insert on public.proofs
  for each row
  execute function public.log_staff_proof_upload();

drop policy if exists "Staff read their department steps" on public.order_steps;
create policy "Staff read their department steps" on public.order_steps
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and status <> 'Locked'
    and (assigned_staff_id is null or assigned_staff_id = auth.uid())
    and exists (
      select 1
      from public.staff_profiles as profile
      join public.staff_departments as assignment on assignment.staff_id = profile.user_id
      where profile.user_id = auth.uid()
        and profile.is_active
        and assignment.department_id = order_steps.department_id
    )
  );

drop policy if exists "Staff read proofs for their departments" on public.proofs;
create policy "Staff read proofs for their departments" on public.proofs
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1
      from public.order_steps as step
      join public.staff_profiles as profile on profile.user_id = auth.uid() and profile.is_active
      join public.staff_departments as assignment
        on assignment.department_id = step.department_id
       and assignment.staff_id = profile.user_id
      where step.id = proofs.order_step_id
        and step.owner_id = proofs.owner_id
        and (step.assigned_staff_id is null or step.assigned_staff_id = auth.uid())
    )
  );

drop policy if exists "Staff upload proofs for their active steps" on public.proofs;
create policy "Staff upload proofs for their active steps" on public.proofs
  for insert to authenticated
  with check (
    owner_id = public.current_app_workspace_owner_id()
    and uploaded_by = auth.uid()
    and exists (
      select 1
      from public.order_steps as step
      join public.staff_profiles as profile on profile.user_id = auth.uid() and profile.is_active
      join public.staff_departments as assignment
        on assignment.department_id = step.department_id
       and assignment.staff_id = profile.user_id
      where step.id = proofs.order_step_id
        and step.owner_id = proofs.owner_id
        and step.status = 'In Progress'
        and step.assigned_staff_id = auth.uid()
    )
  );

drop policy if exists "Staff read activity for their departments" on public.activity_log;
create policy "Staff read activity for their departments" on public.activity_log
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1
      from public.staff_profiles as profile
      where profile.user_id = auth.uid()
        and profile.is_active
    )
    and (
      user_id = auth.uid()
      or exists (
        select 1
        from public.order_steps as step
        join public.staff_departments as assignment
          on assignment.department_id = step.department_id
         and assignment.staff_id = auth.uid()
        where step.id = activity_log.order_step_id
          and step.owner_id = activity_log.owner_id
          and (step.assigned_staff_id is null or step.assigned_staff_id = auth.uid())
      )
    )
  );

drop policy if exists "Staff read assigned job orders" on public.job_orders;
create policy "Staff read assigned job orders" on public.job_orders
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1
      from public.order_steps as step
      join public.staff_profiles as profile on profile.user_id = auth.uid() and profile.is_active
      join public.staff_departments as assignment
        on assignment.department_id = step.department_id
       and assignment.staff_id = profile.user_id
      where step.owner_id = job_orders.owner_id
        and step.order_id = job_orders.raw_data->>'id'
        and (step.assigned_staff_id is null or step.assigned_staff_id = auth.uid())
    )
  );

drop policy if exists "Staff read items for assigned job orders" on public.job_order_items;
create policy "Staff read items for assigned job orders" on public.job_order_items
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1
      from public.job_orders as job
      join public.order_steps as step
        on step.owner_id = job.owner_id
       and step.order_id = job.raw_data->>'id'
      join public.staff_profiles as profile on profile.user_id = auth.uid() and profile.is_active
      join public.staff_departments as assignment
        on assignment.department_id = step.department_id
       and assignment.staff_id = profile.user_id
      where job.owner_id = job_order_items.owner_id
        and coalesce(job.raw_data->>'id', job.raw_data->>'number') = job_order_items.order_source_id
        and (step.assigned_staff_id is null or step.assigned_staff_id = auth.uid())
    )
  );

drop policy if exists "Staff read customers for assigned job orders" on public.customers;
create policy "Staff read customers for assigned job orders" on public.customers
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1
      from public.job_orders as job
      join public.order_steps as step
        on step.owner_id = job.owner_id
       and step.order_id = job.raw_data->>'id'
      join public.staff_profiles as profile on profile.user_id = auth.uid() and profile.is_active
      join public.staff_departments as assignment
        on assignment.department_id = step.department_id
       and assignment.staff_id = profile.user_id
      where job.owner_id = customers.owner_id
        and job.job_order_number = customers.job_order_number
        and (step.assigned_staff_id is null or step.assigned_staff_id = auth.uid())
    )
  );

create or replace function public.can_access_staff_proof(object_name text, for_upload boolean default false)
returns boolean
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  path_parts text[];
  step_id uuid;
  step_row public.order_steps%rowtype;
begin
  path_parts := storage.foldername(object_name);
  if path_parts is null
    or array_length(path_parts, 1) < 4
    or path_parts[1] <> public.current_app_workspace_owner_id()::text
  then
    return false;
  end if;

  begin
    step_id := path_parts[3]::uuid;
  exception when invalid_text_representation then
    return false;
  end;

  select * into step_row
  from public.order_steps
  where id = step_id and owner_id = public.current_app_workspace_owner_id();
  if not found then return false; end if;

  if for_upload then
    return path_parts[4] = auth.uid()::text
      and step_row.status = 'In Progress'
      and step_row.assigned_staff_id = auth.uid()
      and exists (
        select 1 from public.staff_profiles
        where user_id = auth.uid() and is_active
      )
      and exists (
        select 1 from public.staff_departments
        where staff_id = auth.uid() and department_id = step_row.department_id
      );
  end if;

  return public.is_app_manager()
    or (
      exists (
        select 1 from public.staff_profiles
        where user_id = auth.uid() and is_active
      )
      and (
        (step_row.assigned_staff_id is null or step_row.assigned_staff_id = auth.uid())
        and exists (
          select 1 from public.staff_departments
          where staff_id = auth.uid() and department_id = step_row.department_id
        )
      )
    );
end;
$$;

revoke all on function public.can_access_staff_proof(text, boolean) from public, anon;
grant execute on function public.can_access_staff_proof(text, boolean) to authenticated;

drop policy if exists "Staff upload proof files for active steps" on storage.objects;
create policy "Staff upload proof files for active steps" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'staff-proofs'
    and public.can_access_staff_proof(name, true)
  );

drop policy if exists "Staff and managers read proof files" on storage.objects;
create policy "Staff and managers read proof files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'staff-proofs'
    and public.can_access_staff_proof(name, false)
  );

drop policy if exists "Staff delete own active proof files" on storage.objects;
create policy "Staff delete own active proof files" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'staff-proofs'
    and public.can_access_staff_proof(name, true)
  );

notify pgrst, 'reload schema';
