-- Phase 2: quality approval gates and scheduled, deduplicated overdue alerts.

alter table public.order_steps
  add column if not exists reviewed_by uuid references auth.users(id) on delete set null,
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_outcome text
    check (review_outcome is null or review_outcome in ('approved', 'rejected'));

create table if not exists public.overdue_alert_history (
  id uuid primary key default gen_random_uuid(),
  order_id text not null,
  order_step_id uuid references public.order_steps(id) on delete restrict,
  recipient_id uuid not null references public.app_accounts(user_id) on delete restrict,
  due_date date not null,
  notified_at timestamptz not null default now(),
  unique (order_id, recipient_id, due_date)
);

alter table public.overdue_alert_history enable row level security;
drop policy if exists "Admins read overdue alert history" on public.overdue_alert_history;
create policy "Admins read overdue alert history" on public.overdue_alert_history
  for select to authenticated
  using (public.is_app_admin());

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
  if auth.uid() is null or not exists (
    select 1 from public.staff_profiles where user_id = auth.uid() and is_active
  ) then
    raise exception 'An active staff account is required to complete a production step.' using errcode = '42501';
  end if;
  if length(coalesce(p_note, '')) > 2000 then
    raise exception 'The step note must be 2000 characters or fewer.' using errcode = '22023';
  end if;

  select * into step_row
  from public.order_steps
  where id = p_step_id and owner_id = public.current_app_workspace_owner_id()
  for update;
  if not found then
    raise exception 'This production step is not available in your workspace.' using errcode = '42501';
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
    raise exception 'Only the staff member assigned to this step can complete it.' using errcode = '42501';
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
    raise exception 'Upload at least one proof photo from this work session before submitting the step.' using errcode = '23514';
  end if;

  update public.order_steps
  set status = 'Completed',
      completed_at = now(),
      completed_by = auth.uid(),
      approved_by = null,
      approved_at = null,
      reviewed_by = null,
      reviewed_at = null,
      review_outcome = null,
      note = coalesce(p_note, ''),
      updated_at = now()
  where id = step_row.id;

  select name into department_name from public.departments where id = step_row.department_id;
  select display_name into staff_name from public.staff_profiles where user_id = auth.uid();

  insert into public.activity_log (owner_id, user_id, order_id, order_step_id, action, details)
  values (
    step_row.owner_id, auth.uid(), step_row.order_id, step_row.id, 'step_submitted_for_review',
    jsonb_build_object('department', coalesce(department_name, 'Production'),
      'order_number', step_row.order_number, 'note', coalesce(p_note, ''))
  );
  insert into public.notifications (owner_id, user_id, message, order_id, order_step_id)
  values (
    step_row.owner_id, step_row.owner_id,
    format('%s submitted %s for %s. Proof is waiting for quality review.',
      coalesce(staff_name, 'Staff'), coalesce(department_name, 'a production step'),
      coalesce(nullif(step_row.order_number, ''), step_row.order_id)),
    step_row.order_id, step_row.id
  );
end;
$$;

create or replace function public.approve_order_step(p_step_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  step_row public.order_steps%rowtype;
  next_sequence integer;
begin
  if auth.uid() is null or not public.is_app_manager()
    or not exists (
      select 1 from public.app_accounts
      where user_id = auth.uid()
        and role in ('admin', 'secretary')
        and account_status = 'active'
        and is_active
    ) then
    raise exception 'Only an authorized Admin or Secretary can approve production work.' using errcode = '42501';
  end if;

  select * into step_row
  from public.order_steps
  where id = p_step_id and owner_id = public.current_app_workspace_owner_id()
  for update;
  if not found then
    raise exception 'This production step is not available in your workspace.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended(step_row.owner_id::text || ':' || step_row.order_id, 0)
  );
  if step_row.status <> 'Completed' or step_row.approved_at is not null then
    raise exception 'Only work waiting for review can be approved.' using errcode = '23514';
  end if;

  update public.order_steps
  set approved_by = auth.uid(), approved_at = now(),
      reviewed_by = auth.uid(), reviewed_at = now(),
      review_outcome = 'approved', updated_at = now()
  where id = step_row.id;

  if not exists (
    select 1 from public.order_steps as peer
    where peer.owner_id = step_row.owner_id
      and peer.order_id = step_row.order_id
      and peer.sequence = step_row.sequence
      and (peer.status <> 'Completed' or peer.approved_at is null)
  ) then
    select min(sequence) into next_sequence
    from public.order_steps
    where owner_id = step_row.owner_id
      and order_id = step_row.order_id
      and sequence > step_row.sequence
      and status <> 'Completed';

    if next_sequence is not null then
      update public.order_steps
      set status = 'Pending', updated_at = now()
      where owner_id = step_row.owner_id
        and order_id = step_row.order_id
        and sequence = next_sequence
        and status = 'Locked';
    end if;
  end if;

  insert into public.activity_log (owner_id, user_id, order_id, order_step_id, action, details)
  values (
    step_row.owner_id, auth.uid(), step_row.order_id, step_row.id, 'step_approved',
    jsonb_build_object('order_number', step_row.order_number, 'department_id', step_row.department_id)
  );
  insert into public.notifications (owner_id, user_id, message, order_id, order_step_id)
  values (
    step_row.owner_id, coalesce(step_row.assigned_staff_id, auth.uid()),
    format('Your completed work for %s was approved.',
      coalesce(nullif(step_row.order_number, ''), step_row.order_id)),
    step_row.order_id, step_row.id
  );
end;
$$;

create or replace function public.reject_order_step(p_step_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  step_row public.order_steps%rowtype;
begin
  if auth.uid() is null or not public.is_app_manager()
    or not exists (
      select 1 from public.app_accounts
      where user_id = auth.uid()
        and role in ('admin', 'secretary')
        and account_status = 'active'
        and is_active
    ) then
    raise exception 'Only an authorized Admin or Secretary can reject production work.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 or length(p_reason) > 2000 then
    raise exception 'Provide a rejection reason of 1 to 2000 characters.' using errcode = '22023';
  end if;

  select * into step_row
  from public.order_steps
  where id = p_step_id and owner_id = public.current_app_workspace_owner_id()
  for update;
  if not found then
    raise exception 'This production step is not available in your workspace.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended(step_row.owner_id::text || ':' || step_row.order_id, 0)
  );
  if step_row.status <> 'Completed' or step_row.approved_at is not null then
    raise exception 'Only work waiting for review can be rejected.' using errcode = '23514';
  end if;

  update public.order_steps
  set status = 'Needs Redo', reject_reason = trim(p_reason),
      approved_by = null, approved_at = null,
      reviewed_by = auth.uid(), reviewed_at = now(),
      review_outcome = 'rejected', updated_at = now()
  where id = step_row.id;

  insert into public.activity_log (owner_id, user_id, order_id, order_step_id, action, details)
  values (
    step_row.owner_id, auth.uid(), step_row.order_id, step_row.id, 'step_rejected',
    jsonb_build_object('order_number', step_row.order_number, 'reason', trim(p_reason))
  );
  if step_row.assigned_staff_id is not null then
    insert into public.notifications (owner_id, user_id, message, order_id, order_step_id)
    values (
      step_row.owner_id, step_row.assigned_staff_id,
      format('Correction needed for %s: %s',
        coalesce(nullif(step_row.order_number, ''), step_row.order_id), trim(p_reason)),
      step_row.order_id, step_row.id
    );
  end if;
end;
$$;

revoke all on function public.complete_order_step(uuid, text) from public, anon;
grant execute on function public.complete_order_step(uuid, text) to authenticated;
revoke all on function public.approve_order_step(uuid) from public, anon;
grant execute on function public.approve_order_step(uuid) to authenticated;
revoke all on function public.reject_order_step(uuid, text) from public, anon;
grant execute on function public.reject_order_step(uuid, text) to authenticated;

create or replace function public.scan_overdue_production()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  order_row record;
  recipient uuid;
  sent_count integer := 0;
  inserted_id uuid;
begin
  for order_row in
    select job.owner_id, job.raw_data->>'id' as order_id,
      job.job_order_number, job.customer_name, job.due_date, job.status
    from public.job_orders as job
    where job.status not in ('Completed', 'Cancelled', 'Done', 'Finished')
      and job.due_date < current_date
      and nullif(job.raw_data->>'id', '') is not null
  loop
    for recipient in
      select account.user_id
      from public.app_accounts as account
      where account.is_active
        and account.account_status = 'active'
        and account.role in ('admin', 'secretary')
      union
      select account.user_id
      from public.app_accounts as account
      join public.order_steps as step on step.assigned_staff_id = account.user_id
      where step.owner_id = order_row.owner_id
        and step.order_id = order_row.order_id
        and step.status in ('Pending', 'In Progress', 'Needs Redo')
        and account.role = 'staff'
        and account.account_status = 'active'
        and account.is_active
    loop
      inserted_id := null;
      insert into public.overdue_alert_history (order_id, order_step_id, recipient_id, due_date)
      values (
        order_row.order_id,
        coalesce(
          (select step.id from public.order_steps as step
           where step.owner_id = order_row.owner_id
             and step.order_id = order_row.order_id
             and step.assigned_staff_id = recipient
             and step.status in ('Pending', 'In Progress', 'Needs Redo')
           order by step.sequence limit 1),
          (select step.id from public.order_steps as step
           where step.owner_id = order_row.owner_id
             and step.order_id = order_row.order_id
             and step.status in ('Pending', 'In Progress', 'Needs Redo')
           order by step.sequence limit 1)
        ),
        recipient,
        order_row.due_date
      )
      on conflict (order_id, recipient_id, due_date) do nothing
      returning id into inserted_id;

      if inserted_id is not null then
        insert into public.notifications (owner_id, user_id, message, order_id, order_step_id)
        values (
          order_row.owner_id, recipient,
          format('Overdue Job Order: %s (%s) was due %s.',
            coalesce(nullif(order_row.job_order_number, ''), order_row.order_id),
            coalesce(order_row.customer_name, 'customer not set'),
            order_row.due_date),
          order_row.order_id,
          (select alert.order_step_id
           from public.overdue_alert_history as alert
           where alert.id = inserted_id)
        );
        sent_count := sent_count + 1;
      end if;
    end loop;
  end loop;
  return sent_count;
end;
$$;

revoke all on function public.scan_overdue_production() from public, anon, authenticated;
grant execute on function public.scan_overdue_production() to service_role;

notify pgrst, 'reload schema';
