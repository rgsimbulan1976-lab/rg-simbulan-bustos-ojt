-- Phase 3: immutable assignment history and admin-only production reporting.

alter table public.staff_assignment_history
  add column if not exists department_id uuid references public.departments(id) on delete restrict,
  add column if not exists previous_status text,
  add column if not exists current_status text;

alter table public.department_ownership_history
  add column if not exists department_name text,
  add column if not exists previous_member_ids uuid[] not null default '{}'::uuid[],
  add column if not exists new_member_ids uuid[] not null default '{}'::uuid[];

update public.department_ownership_history as history
set department_name = coalesce(history.department_name, department.name),
    previous_member_ids = case
      when cardinality(history.previous_member_ids) = 0 and history.previous_staff_id is not null
        then array[history.previous_staff_id]
      else history.previous_member_ids
    end,
    new_member_ids = case
      when cardinality(history.new_member_ids) = 0 and history.new_staff_id is not null
        then array[history.new_staff_id]
      else history.new_member_ids
    end
from public.departments as department
where department.id = history.department_id;

create table if not exists public.order_step_assignment_history (
  id uuid primary key default gen_random_uuid(),
  legacy_history_id uuid unique references public.staff_assignment_history(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  order_id text not null,
  order_number text not null default '',
  order_step_id uuid not null references public.order_steps(id) on delete restrict,
  department_id uuid references public.departments(id) on delete restrict,
  previous_staff_id uuid references auth.users(id) on delete restrict,
  previous_staff_name text,
  new_staff_id uuid references auth.users(id) on delete restrict,
  new_staff_name text,
  previous_status text,
  current_status text,
  reason text not null,
  changed_by uuid references auth.users(id) on delete restrict,
  changed_at timestamptz not null default now(),
  check (previous_staff_id is distinct from new_staff_id)
);

create index if not exists order_step_assignment_history_order_idx
  on public.order_step_assignment_history (owner_id, order_id, changed_at desc);
create index if not exists order_step_assignment_history_staff_idx
  on public.order_step_assignment_history (new_staff_id, changed_at desc);
create index if not exists order_step_assignment_history_department_idx
  on public.order_step_assignment_history (department_id, changed_at desc);
create index if not exists activity_log_step_action_created_idx
  on public.activity_log (owner_id, order_step_id, action, created_at desc);
create index if not exists job_orders_owner_raw_id_idx
  on public.job_orders (owner_id, (raw_data->>'id'));
create index if not exists order_steps_owner_department_status_idx
  on public.order_steps (owner_id, department_id, status);
create index if not exists department_ownership_history_effective_idx
  on public.department_ownership_history (effective_at desc);

insert into public.order_step_assignment_history (
  legacy_history_id, owner_id, order_id, order_number, order_step_id, department_id,
  previous_staff_id, previous_staff_name, new_staff_id, new_staff_name,
  previous_status, current_status, reason, changed_by, changed_at
)
select history.id, history.owner_id, history.order_id,
  coalesce(step.order_number, ''), history.order_step_id,
  coalesce(history.department_id, step.department_id),
  history.previous_staff_id, previous_profile.display_name,
  history.new_staff_id, new_profile.display_name,
  history.previous_status, history.current_status, history.reassignment_reason,
  history.reassigned_by, history.reassigned_at
from public.staff_assignment_history as history
left join public.order_steps as step on step.id = history.order_step_id
left join public.staff_profiles as previous_profile on previous_profile.user_id = history.previous_staff_id
left join public.staff_profiles as new_profile on new_profile.user_id = history.new_staff_id
on conflict (legacy_history_id) do nothing;

alter table public.order_steps
  add column if not exists paused_at timestamptz,
  add column if not exists pause_reason text not null default '';

alter table public.order_steps
  drop constraint if exists order_steps_paused_only_in_progress;
alter table public.order_steps
  add constraint order_steps_paused_only_in_progress
  check (paused_at is null or status = 'In Progress');

alter table public.order_step_assignment_history enable row level security;

drop policy if exists "Admins read order step assignment history" on public.order_step_assignment_history;
create policy "Admins read order step assignment history" on public.order_step_assignment_history
  for select to authenticated
  using (
    public.is_app_admin()
    and exists (
      select 1 from public.app_accounts as account
      where account.user_id = auth.uid()
        and account.role = 'admin'
        and account.is_active
        and account.account_status = 'active'
    )
  );

drop policy if exists "Admins read staff assignment history" on public.staff_assignment_history;
create policy "Admins read staff assignment history" on public.staff_assignment_history
  for select to authenticated
  using (
    public.is_app_admin()
    and exists (
      select 1 from public.app_accounts as account
      where account.user_id = auth.uid() and account.role = 'admin'
        and account.is_active and account.account_status = 'active'
    )
  );

drop policy if exists "Admins read department ownership history" on public.department_ownership_history;
create policy "Admins read department ownership history" on public.department_ownership_history
  for select to authenticated
  using (
    public.is_app_admin()
    and exists (
      select 1 from public.app_accounts as account
      where account.user_id = auth.uid() and account.role = 'admin'
        and account.is_active and account.account_status = 'active'
    )
  );

drop policy if exists "Admins read staff reactivation history" on public.staff_reactivation_history;
create policy "Admins read staff reactivation history" on public.staff_reactivation_history
  for select to authenticated
  using (
    public.is_app_admin()
    and exists (
      select 1 from public.app_accounts as account
      where account.user_id = auth.uid() and account.role = 'admin'
        and account.is_active and account.account_status = 'active'
    )
  );

drop policy if exists "Admins read account handover history" on public.account_handover_history;
create policy "Admins read account handover history" on public.account_handover_history
  for select to authenticated
  using (
    public.is_app_admin()
    and exists (
      select 1 from public.app_accounts as account
      where account.user_id = auth.uid() and account.role = 'admin'
        and account.is_active and account.account_status = 'active'
    )
  );

drop policy if exists "Admins read secretary job order history" on public.secretary_job_order_assignment_history;
create policy "Admins read secretary job order history" on public.secretary_job_order_assignment_history
  for select to authenticated
  using (
    public.is_app_admin()
    and exists (
      select 1 from public.app_accounts as account
      where account.user_id = auth.uid() and account.role = 'admin'
        and account.is_active and account.account_status = 'active'
    )
  );

revoke insert, update, delete, truncate on public.order_step_assignment_history from public, anon, authenticated;
revoke insert, update, delete, truncate on public.staff_assignment_history from public, anon, authenticated;
revoke insert, update, delete, truncate on public.department_ownership_history from public, anon, authenticated;
revoke insert, update, delete, truncate on public.staff_reactivation_history from public, anon, authenticated;
revoke insert, update, delete, truncate on public.account_handover_history from public, anon, authenticated;
revoke insert, update, delete, truncate on public.secretary_job_order_assignment_history from public, anon, authenticated;
grant select on public.order_step_assignment_history to authenticated;
grant select on public.staff_assignment_history to authenticated;
grant select on public.department_ownership_history to authenticated;
grant select on public.staff_reactivation_history to authenticated;
grant select on public.account_handover_history to authenticated;
grant select on public.secretary_job_order_assignment_history to authenticated;

create or replace function public.prevent_accountability_history_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'Accountability history is append-only.'
    using errcode = '42501';
end;
$$;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'order_step_assignment_history',
    'staff_assignment_history',
    'department_ownership_history',
    'staff_reactivation_history',
    'account_handover_history',
    'secretary_job_order_assignment_history'
  ]
  loop
    execute format('drop trigger if exists accountability_history_immutable on public.%I', table_name);
    execute format(
      'create trigger accountability_history_immutable before update or delete on public.%I for each row execute function public.prevent_accountability_history_mutation()',
      table_name
    );
  end loop;
end;
$$;

create or replace function public.fill_department_history_snapshot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.department_name is null then
    select name into new.department_name
    from public.departments
    where id = new.department_id;
  end if;
  if cardinality(new.previous_member_ids) = 0 and new.previous_staff_id is not null then
    new.previous_member_ids := array[new.previous_staff_id];
  end if;
  if cardinality(new.new_member_ids) = 0 and new.new_staff_id is not null then
    new.new_member_ids := array[new.new_staff_id];
  end if;
  return new;
end;
$$;

drop trigger if exists department_history_snapshot on public.department_ownership_history;
create trigger department_history_snapshot
before insert on public.department_ownership_history
for each row execute function public.fill_department_history_snapshot();

create or replace function public.record_order_step_assignment_event()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  previous_assignee uuid;
  previous_step_status text;
  change_reason text;
begin
  if tg_op = 'UPDATE' then
    if old.assigned_staff_id is not distinct from new.assigned_staff_id then
      return new;
    end if;
    previous_assignee := old.assigned_staff_id;
    previous_step_status := old.status;
  else
    if new.assigned_staff_id is null then
      return new;
    end if;
    previous_assignee := null;
    previous_step_status := null;
  end if;

  if auth.uid() is null and auth.role() = 'service_role' then
    return new;
  end if;

  change_reason := case
    when new.assigned_staff_id is null then 'unassigned'
    when previous_assignee is null then 'initial_assignment'
    else 'reassigned'
  end;

  insert into public.order_step_assignment_history (
    owner_id, order_id, order_number, order_step_id, department_id,
    previous_staff_id, previous_staff_name, new_staff_id, new_staff_name,
    previous_status, current_status, reason, changed_by
  )
  select new.owner_id, new.order_id, new.order_number, new.id, new.department_id,
    previous_assignee, previous_profile.display_name,
    new.assigned_staff_id, new_profile.display_name,
    previous_step_status, new.status, change_reason, auth.uid()
  from (select 1) as singleton
  left join public.staff_profiles as previous_profile on previous_profile.user_id = previous_assignee
  left join public.staff_profiles as new_profile on new_profile.user_id = new.assigned_staff_id;

  return new;
end;
$$;

drop trigger if exists order_step_assignment_created on public.order_steps;
create trigger order_step_assignment_created
after insert on public.order_steps
for each row execute function public.record_order_step_assignment_event();

drop trigger if exists order_step_assignment_changed on public.order_steps;
create trigger order_step_assignment_changed
after update of assigned_staff_id on public.order_steps
for each row execute function public.record_order_step_assignment_event();

create or replace function public.record_legacy_staff_handover_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.order_step_assignment_history (
    legacy_history_id, owner_id, order_id, order_number, order_step_id, department_id,
    previous_staff_id, previous_staff_name, new_staff_id, new_staff_name,
    previous_status, current_status, reason, changed_by, changed_at
  )
  select new.id, new.owner_id, new.order_id, coalesce(step.order_number, ''),
    new.order_step_id, coalesce(new.department_id, step.department_id),
    new.previous_staff_id, previous_profile.display_name,
    new.new_staff_id, new_profile.display_name,
    new.previous_status, new.current_status, new.reassignment_reason,
    new.reassigned_by, new.reassigned_at
  from public.order_steps as step
  left join public.staff_profiles as previous_profile on previous_profile.user_id = new.previous_staff_id
  left join public.staff_profiles as new_profile on new_profile.user_id = new.new_staff_id
  where step.id = new.order_step_id
  on conflict (legacy_history_id) do nothing;
  return new;
end;
$$;

drop trigger if exists staff_handover_assignment_event on public.staff_assignment_history;
create trigger staff_handover_assignment_event
after insert on public.staff_assignment_history
for each row execute function public.record_legacy_staff_handover_event();

create or replace function public.record_order_step_status_event()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  previous_step_status text;
  action_name text;
begin
  if tg_op = 'UPDATE' then
    if old.status is not distinct from new.status then
      return new;
    end if;
    previous_step_status := old.status;
  else
    previous_step_status := null;
  end if;

  action_name := case when new.status = 'Pending' then 'step_became_pending' else 'step_status_changed' end;
  insert into public.activity_log (
    owner_id, user_id, order_id, order_step_id, action, details
  ) values (
    new.owner_id, auth.uid(), new.order_id, new.id, action_name,
    jsonb_build_object(
      'order_number', new.order_number,
      'department_id', new.department_id,
      'assigned_staff_id', new.assigned_staff_id,
      'previous_status', previous_step_status,
      'current_status', new.status
    )
  );
  return new;
end;
$$;

drop trigger if exists order_step_status_event_created on public.order_steps;
create trigger order_step_status_event_created
after insert on public.order_steps
for each row execute function public.record_order_step_status_event();

drop trigger if exists order_step_status_event_changed on public.order_steps;
create trigger order_step_status_event_changed
after update of status on public.order_steps
for each row execute function public.record_order_step_status_event();

create or replace function public.enrich_quality_review_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  assigned_staff uuid;
  department uuid;
begin
  if new.action in ('step_started', 'step_resumed') then
    new.details := coalesce(new.details, '{}'::jsonb) || jsonb_build_object(
      'phase3_active_clock', true,
      'assigned_staff_id', new.user_id
    );
    return new;
  end if;
  if new.action not in ('step_approved', 'step_rejected') or new.order_step_id is null then
    return new;
  end if;
  select assigned_staff_id, department_id
  into assigned_staff, department
  from public.order_steps
  where id = new.order_step_id and owner_id = new.owner_id;
  new.details := coalesce(new.details, '{}'::jsonb) || jsonb_build_object(
    'assigned_staff_id', coalesce(
      nullif(new.details->>'assigned_staff_id', '')::uuid,
      assigned_staff
    ),
    'department_id', department
  );
  return new;
end;
$$;

drop trigger if exists quality_review_activity_staff_snapshot on public.activity_log;
create trigger quality_review_activity_staff_snapshot
before insert on public.activity_log
for each row execute function public.enrich_quality_review_activity();

insert into public.activity_log (
  owner_id, user_id, order_id, order_step_id, action, details, created_at
)
select step.owner_id, step.reviewed_by, step.order_id, step.id,
  case step.review_outcome when 'approved' then 'step_approved' else 'step_rejected' end,
  jsonb_build_object(
    'order_number', step.order_number,
    'department_id', step.department_id,
    'assigned_staff_id', step.completed_by,
    'reason', case when step.review_outcome = 'rejected' then step.reject_reason else null end
  ),
  step.reviewed_at
from public.order_steps as step
where step.review_outcome in ('approved', 'rejected')
  and step.reviewed_at is not null
  and step.reviewed_by is not null
  and step.completed_by is not null
  and not exists (
    select 1 from public.activity_log as event
    where event.order_step_id = step.id
      and event.action = case step.review_outcome when 'approved' then 'step_approved' else 'step_rejected' end
      and event.created_at = step.reviewed_at
  );

update public.activity_log as event
set details = coalesce(event.details, '{}'::jsonb) || jsonb_build_object(
  'assigned_staff_id', step.completed_by,
  'department_id', step.department_id
)
from public.order_steps as step
where step.id = event.order_step_id
  and step.owner_id = event.owner_id
  and event.action in ('step_approved', 'step_rejected')
  and event.created_at = step.reviewed_at
  and step.review_outcome = case event.action
    when 'step_approved' then 'approved'
    else 'rejected'
  end
  and step.completed_by is not null
  and nullif(event.details->>'assigned_staff_id', '') is null;

create or replace function public.admin_set_staff_departments(
  p_staff_id uuid,
  p_department_ids uuid[],
  p_admin_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  requested_ids uuid[];
  v_department_id uuid;
  previous_members uuid[];
  new_members uuid[];
  department_name text;
  changed_count integer := 0;
begin
  if not exists (
    select 1 from public.app_accounts
    where user_id = p_admin_id and role = 'admin'
      and is_active and account_status = 'active'
  ) then
    raise exception 'Only an active administrator can update staff department assignments.'
      using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 or length(p_reason) > 500 then
    raise exception 'Enter a reason for changing department assignments.'
      using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct selected.department_id order by selected.department_id), '{}'::uuid[])
  into requested_ids
  from unnest(coalesce(p_department_ids, '{}'::uuid[])) as selected(department_id)
  where selected.department_id is not null;

  if cardinality(requested_ids) > 0 and not exists (
    select 1
    from public.staff_profiles as profile
    join public.app_accounts as account on account.user_id = profile.user_id
    where profile.user_id = p_staff_id and profile.is_active
      and account.role = 'staff' and account.is_active and account.account_status = 'active'
  ) then
    raise exception 'Department assignments require an active staff account.'
      using errcode = '23514';
  end if;

  if exists (
    select 1 from unnest(requested_ids) as selected(department_id)
    left join public.departments as department
      on department.id = selected.department_id and department.is_active
    where department.id is null
  ) then
    raise exception 'One or more selected departments are inactive or unavailable.'
      using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.staff_departments as assignment
    join public.staff_profiles as profile on profile.user_id = assignment.staff_id
    where assignment.department_id = any(requested_ids)
      and assignment.staff_id <> p_staff_id
      and profile.is_active
  ) then
    raise exception 'A selected department is already assigned to another active staff member.'
      using errcode = '23505';
  end if;

  for v_department_id in
    select distinct touched.department_id
    from (
      select assignment.department_id
      from public.staff_departments as assignment
      where assignment.staff_id = p_staff_id
      union
      select unnest(requested_ids)
    ) as touched
  loop
    select coalesce(array_agg(assignment.staff_id order by assignment.staff_id), '{}'::uuid[])
    into previous_members
    from public.staff_departments as assignment
    where assignment.department_id = v_department_id;

    if v_department_id = any(requested_ids) then
      delete from public.staff_departments as assignment
      using public.staff_profiles as profile
    where assignment.department_id = v_department_id
        and assignment.staff_id = profile.user_id
        and assignment.staff_id <> p_staff_id
        and not profile.is_active;
      insert into public.staff_departments (staff_id, department_id)
    values (p_staff_id, v_department_id)
      on conflict (staff_id, department_id) do nothing;
    else
      delete from public.staff_departments
    where staff_id = p_staff_id and department_id = v_department_id;
    end if;

    select coalesce(array_agg(assignment.staff_id order by assignment.staff_id), '{}'::uuid[])
    into new_members
    from public.staff_departments as assignment
    where assignment.department_id = v_department_id;

    if previous_members is distinct from new_members then
      select name into department_name from public.departments where id = v_department_id;
      insert into public.department_ownership_history (
        department_id, department_name, previous_staff_id, new_staff_id,
        previous_member_ids, new_member_ids, reason, changed_by
      ) values (
        v_department_id, department_name, previous_members[1], new_members[1],
        previous_members, new_members, trim(p_reason), p_admin_id
      );
      changed_count := changed_count + 1;
    end if;
  end loop;

  return jsonb_build_object('changed_departments', changed_count);
end;
$$;

revoke all on function public.admin_set_staff_departments(uuid, uuid[], uuid, text) from public, anon, authenticated;
grant execute on function public.admin_set_staff_departments(uuid, uuid[], uuid, text) to service_role;

create or replace function public.reactivate_staff_account_with_history(
  p_staff_id uuid,
  p_department_ids uuid[],
  p_admin_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  requested_ids uuid[];
  previous_department_ids uuid[];
  v_department_id uuid;
  previous_members uuid[];
  new_members uuid[];
  department_name text;
begin
  if not exists (
    select 1 from public.app_accounts
    where user_id = p_admin_id and role = 'admin'
      and is_active and account_status = 'active'
  ) then
    raise exception 'Only an active administrator can reactivate an account.'
      using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.app_accounts
    where user_id = p_staff_id and role = 'staff'
      and account_status in ('inactive', 'resigned')
  ) then
    raise exception 'This staff account is not eligible for reactivation.'
      using errcode = '23514';
  end if;

  select coalesce(array_agg(distinct selected.department_id order by selected.department_id), '{}'::uuid[])
  into requested_ids
  from unnest(coalesce(p_department_ids, '{}'::uuid[])) as selected(department_id)
  where selected.department_id is not null;
  if cardinality(requested_ids) = 0 then
    raise exception 'Select at least one department before reactivating a staff account.'
      using errcode = '23514';
  end if;
  if exists (
    select 1 from unnest(requested_ids) as selected(department_id)
    left join public.departments as department
      on department.id = selected.department_id and department.is_active
    where department.id is null
  ) then
    raise exception 'One or more selected departments are inactive or unavailable.'
      using errcode = '23514';
  end if;
  if exists (
    select 1 from public.staff_departments as assignment
    where assignment.department_id = any(requested_ids)
      and assignment.staff_id <> p_staff_id
  ) then
    raise exception 'A selected department is already assigned to another staff member.'
      using errcode = '23505';
  end if;

  select coalesce(array_agg(distinct department_id order by department_id), '{}'::uuid[])
  into previous_department_ids
  from public.staff_departments
  where staff_id = p_staff_id;

  for v_department_id in
    select distinct touched.department_id
    from (
      select assignment.department_id
      from public.staff_departments as assignment
      where assignment.staff_id = p_staff_id
      union
      select unnest(requested_ids)
    ) as touched
  loop
    select coalesce(array_agg(assignment.staff_id order by assignment.staff_id), '{}'::uuid[])
    into previous_members
    from public.staff_departments as assignment
    where assignment.department_id = v_department_id;

    if v_department_id = any(requested_ids) then
      insert into public.staff_departments (staff_id, department_id)
    values (p_staff_id, v_department_id)
      on conflict (staff_id, department_id) do nothing;
    else
      delete from public.staff_departments as assignment
      where assignment.staff_id = p_staff_id
      and assignment.department_id = v_department_id;
    end if;

    select coalesce(array_agg(assignment.staff_id order by assignment.staff_id), '{}'::uuid[])
    into new_members
    from public.staff_departments as assignment
    where assignment.department_id = v_department_id;

    if previous_members is distinct from new_members then
      select name into department_name from public.departments where id = v_department_id;
      insert into public.department_ownership_history (
        department_id, department_name, previous_staff_id, new_staff_id,
        previous_member_ids, new_member_ids, reason, changed_by
      ) values (
        v_department_id, department_name, previous_members[1], new_members[1],
        previous_members, new_members, 'Staff account reactivation', p_admin_id
      );
    end if;
  end loop;

  insert into public.staff_reactivation_history (
    staff_id, reactivated_by, previous_department_ids, restored_department_ids
  ) values (p_staff_id, p_admin_id, previous_department_ids, requested_ids);

  update public.staff_profiles set is_active = true where user_id = p_staff_id;
  update public.app_accounts
  set is_active = true,
      account_status = 'active',
      failed_login_attempts = 0,
      last_failed_login_at = null,
      status_changed_at = now(),
      updated_at = now()
  where user_id = p_staff_id;

  return jsonb_build_object('reactivated', true, 'restored_department_ids', requested_ids);
end;
$$;

revoke all on function public.reactivate_staff_account_with_history(uuid, uuid[], uuid) from public, anon, authenticated;
grant execute on function public.reactivate_staff_account_with_history(uuid, uuid[], uuid) to service_role;

create or replace function public.pause_order_step(p_step_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  step_row public.order_steps%rowtype;
begin
  if auth.uid() is null or not exists (
    select 1
    from public.staff_profiles as profile
    join public.app_accounts as account on account.user_id = profile.user_id
    where profile.user_id = auth.uid()
      and profile.is_active and account.role = 'staff'
      and account.is_active and account.account_status = 'active'
  ) then
    raise exception 'An active staff account is required to pause work.'
      using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 or length(p_reason) > 500 then
    raise exception 'Enter a reason for pausing this production step.'
      using errcode = '22023';
  end if;

  select * into step_row
  from public.order_steps
  where id = p_step_id and owner_id = public.current_app_workspace_owner_id()
  for update;
  if not found or step_row.assigned_staff_id is distinct from auth.uid() then
    raise exception 'Only the assigned staff member can pause this production step.'
      using errcode = '42501';
  end if;
  if step_row.status <> 'In Progress' or step_row.paused_at is not null then
    raise exception 'Only active, unpaused production work can be paused.'
      using errcode = '23514';
  end if;

  update public.order_steps
  set paused_at = now(), pause_reason = trim(p_reason), updated_at = now()
  where id = p_step_id;
  insert into public.activity_log (owner_id, user_id, order_id, order_step_id, action, details)
  values (
    step_row.owner_id, auth.uid(), step_row.order_id, step_row.id, 'step_paused',
    jsonb_build_object('reason', trim(p_reason), 'assigned_staff_id', auth.uid(),
      'department_id', step_row.department_id)
  );
end;
$$;

create or replace function public.resume_order_step(p_step_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  step_row public.order_steps%rowtype;
  previous_reason text;
begin
  if auth.uid() is null or not exists (
    select 1
    from public.staff_profiles as profile
    join public.app_accounts as account on account.user_id = profile.user_id
    where profile.user_id = auth.uid()
      and profile.is_active and account.role = 'staff'
      and account.is_active and account.account_status = 'active'
  ) then
    raise exception 'An active staff account is required to resume work.'
      using errcode = '42501';
  end if;

  select * into step_row
  from public.order_steps
  where id = p_step_id and owner_id = public.current_app_workspace_owner_id()
  for update;
  if not found or step_row.assigned_staff_id is distinct from auth.uid() then
    raise exception 'Only the assigned staff member can resume this production step.'
      using errcode = '42501';
  end if;
  if step_row.status <> 'In Progress' or step_row.paused_at is null then
    raise exception 'This production step is not paused.'
      using errcode = '23514';
  end if;

  previous_reason := step_row.pause_reason;
  update public.order_steps
  set paused_at = null, pause_reason = '', updated_at = now()
  where id = p_step_id;
  insert into public.activity_log (owner_id, user_id, order_id, order_step_id, action, details)
  values (
    step_row.owner_id, auth.uid(), step_row.order_id, step_row.id, 'step_resumed',
    jsonb_build_object('previous_pause_reason', previous_reason,
      'assigned_staff_id', auth.uid(), 'department_id', step_row.department_id)
  );
end;
$$;

revoke all on function public.pause_order_step(uuid, text) from public, anon, authenticated;
grant execute on function public.pause_order_step(uuid, text) to authenticated;
revoke all on function public.resume_order_step(uuid) from public, anon, authenticated;
grant execute on function public.resume_order_step(uuid) to authenticated;

create or replace function public.prevent_completion_while_paused()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.paused_at is not null and new.status = 'Completed' then
    raise exception 'Resume paused work before submitting it for quality review.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_completion_while_paused on public.order_steps;
create trigger prevent_completion_while_paused
before update of status on public.order_steps
for each row execute function public.prevent_completion_while_paused();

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
      and step_row.paused_at is null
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
      and (step_row.assigned_staff_id is null or step_row.assigned_staff_id = auth.uid())
      and exists (
        select 1 from public.staff_departments
        where staff_id = auth.uid() and department_id = step_row.department_id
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

drop policy if exists "Staff upload proofs for their active steps" on public.proofs;
create policy "Staff upload proofs for their active steps" on public.proofs
  for insert to authenticated
  with check (
    owner_id = public.current_app_workspace_owner_id()
    and uploaded_by = auth.uid()
    and exists (
      select 1 from public.order_steps as step
      join public.staff_profiles as profile on profile.user_id = auth.uid() and profile.is_active
      join public.staff_departments as assignment
        on assignment.department_id = step.department_id and assignment.staff_id = profile.user_id
      where step.id = proofs.order_step_id
        and step.owner_id = proofs.owner_id
        and step.status = 'In Progress'
        and step.paused_at is null
        and step.assigned_staff_id = auth.uid()
    )
  );

create or replace function public.admin_staff_performance_report(
  p_from timestamptz,
  p_to timestamptz,
  p_staff_id uuid default null,
  p_department_id uuid default null,
  p_status text default null
)
returns table (
  staff_id uuid,
  staff_name text,
  department_id uuid,
  department_name text,
  completed_steps bigint,
  pending_assignments bigint,
  in_progress_assignments bigint,
  paused_assignments bigint,
  needs_redo_assignments bigint,
  overdue_assignments bigint,
  awaiting_review_assignments bigint,
  rework_events bigint,
  active_seconds numeric,
  active_steps bigint,
  average_active_seconds numeric
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null or not public.is_app_admin() or not exists (
    select 1 from public.app_accounts as account
    where account.user_id = auth.uid() and account.role = 'admin'
      and account.is_active and account.account_status = 'active'
  ) then
    raise exception 'Only an active administrator can view staff performance reports.'
      using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception 'Choose a valid report date range.'
      using errcode = '22023';
  end if;
  if p_status is not null and p_status not in ('All', 'Pending', 'In Progress', 'Needs Redo', 'Completed') then
    raise exception 'Choose a valid production status filter.'
      using errcode = '22023';
  end if;

  return query
  with current_load as (
    select step.assigned_staff_id as staff_id, step.department_id,
      count(*) filter (where step.status = 'Pending') as pending_assignments,
      count(*) filter (where step.status = 'In Progress' and step.paused_at is null) as in_progress_assignments,
      count(*) filter (where step.status = 'In Progress' and step.paused_at is not null) as paused_assignments,
      count(*) filter (where step.status = 'Needs Redo') as needs_redo_assignments,
      count(*) filter (where step.status = 'Completed' and step.approved_at is null) as awaiting_review_assignments,
      count(*) filter (where job.due_date < current_date) as overdue_assignments
    from public.order_steps as step
    left join public.job_orders as job
      on job.owner_id = step.owner_id and job.raw_data->>'id' = step.order_id
    where step.assigned_staff_id is not null
      and step.status in ('Pending', 'In Progress', 'Needs Redo', 'Completed')
      and (p_staff_id is null or step.assigned_staff_id = p_staff_id)
      and (p_department_id is null or step.department_id = p_department_id)
      and (p_status is null or p_status = 'All' or step.status = p_status)
    group by step.assigned_staff_id, step.department_id
  ),
  active_segments as (
    select opener.user_id as staff_id, step.department_id, step.id as order_step_id,
      closer.action as close_action,
      extract(epoch from (closer.created_at - greatest(opener.created_at, p_from)))::numeric as duration_seconds
    from public.activity_log as closer
    join public.order_steps as step
      on step.id = closer.order_step_id and step.owner_id = closer.owner_id
    cross join lateral (
      select candidate.user_id, candidate.created_at
      from public.activity_log as candidate
      where candidate.owner_id = closer.owner_id
        and candidate.order_step_id = closer.order_step_id
        and candidate.action in ('step_started', 'step_resumed')
        and candidate.details->>'phase3_active_clock' = 'true'
        and candidate.created_at < closer.created_at
        and not exists (
          select 1 from public.activity_log as intervening
          where intervening.owner_id = closer.owner_id
            and intervening.order_step_id = closer.order_step_id
            and intervening.action in ('step_paused', 'step_completed', 'step_submitted_for_review')
            and intervening.created_at > candidate.created_at
            and intervening.created_at < closer.created_at
        )
      order by candidate.created_at desc, candidate.id desc
      limit 1
    ) as opener
    where closer.action in ('step_paused', 'step_completed', 'step_submitted_for_review')
      and closer.created_at >= p_from and closer.created_at < p_to
      and opener.user_id is not null
      and closer.created_at > opener.created_at
      and (p_staff_id is null or opener.user_id = p_staff_id)
      and (p_department_id is null or step.department_id = p_department_id)
      and (p_status is null or p_status = 'All' or step.status = p_status)
  ),
  active_by_step as (
    select active_segments.staff_id, active_segments.department_id,
      active_segments.order_step_id,
      sum(active_segments.duration_seconds)::numeric as duration_seconds,
      bool_or(active_segments.close_action in ('step_completed', 'step_submitted_for_review')) as submitted
    from active_segments
    group by active_segments.staff_id, active_segments.department_id, active_segments.order_step_id
  ),
  approved as (
    select (event.details->>'assigned_staff_id')::uuid as staff_id,
      step.department_id, count(*) as completed_steps
    from public.activity_log as event
    join public.order_steps as step
      on step.id = event.order_step_id and step.owner_id = event.owner_id
    where event.action = 'step_approved'
      and event.created_at >= p_from and event.created_at < p_to
      and nullif(event.details->>'assigned_staff_id', '') is not null
      and (p_status is null or p_status in ('All', 'Completed'))
      and (p_staff_id is null or event.details->>'assigned_staff_id' = p_staff_id::text)
      and (p_department_id is null or step.department_id = p_department_id)
    group by (event.details->>'assigned_staff_id')::uuid, step.department_id
  ),
  rework as (
    select (event.details->>'assigned_staff_id')::uuid as staff_id,
      step.department_id, count(*) as rework_events
    from public.activity_log as event
    join public.order_steps as step
      on step.id = event.order_step_id and step.owner_id = event.owner_id
    where event.action = 'step_rejected'
      and event.created_at >= p_from and event.created_at < p_to
      and nullif(event.details->>'assigned_staff_id', '') is not null
      and (p_status is null or p_status in ('All', 'Needs Redo'))
      and (p_staff_id is null or event.details->>'assigned_staff_id' = p_staff_id::text)
      and (p_department_id is null or step.department_id = p_department_id)
    group by (event.details->>'assigned_staff_id')::uuid, step.department_id
  ),
  event_rollup as (
    select source.staff_id, source.department_id,
      sum(source.completed_steps)::bigint as completed_steps,
      sum(source.rework_events)::bigint as rework_events,
      sum(source.active_seconds)::numeric as active_seconds,
      sum(source.active_steps)::bigint as active_steps,
      avg(source.average_active_seconds)::numeric as average_active_seconds
    from (
      select approved.staff_id, approved.department_id, approved.completed_steps,
        0::bigint as rework_events, null::numeric as active_seconds,
        0::bigint as active_steps, null::numeric as average_active_seconds
      from approved
      union all
      select rework.staff_id, rework.department_id, 0::bigint,
        rework.rework_events, null::numeric, 0::bigint, null::numeric
      from rework
      union all
      select active_by_step.staff_id, active_by_step.department_id, 0::bigint,
        0::bigint, active_by_step.duration_seconds,
        case when active_by_step.submitted then 1::bigint else 0::bigint end,
        case when active_by_step.submitted then active_by_step.duration_seconds else null::numeric end
      from active_by_step
    ) as source
    group by source.staff_id, source.department_id
  ),
  keys as (
    select current_load.staff_id, current_load.department_id from current_load
    union
    select event_rollup.staff_id, event_rollup.department_id from event_rollup
  )
  select keys.staff_id,
    coalesce(profile.display_name, account.display_name, account.email, 'Staff') as staff_name,
    keys.department_id, department.name as department_name,
    coalesce(event_rollup.completed_steps, 0),
    coalesce(current_load.pending_assignments, 0),
    coalesce(current_load.in_progress_assignments, 0),
    coalesce(current_load.paused_assignments, 0),
    coalesce(current_load.needs_redo_assignments, 0),
    coalesce(current_load.overdue_assignments, 0),
    coalesce(current_load.awaiting_review_assignments, 0),
    coalesce(event_rollup.rework_events, 0),
    event_rollup.active_seconds,
    coalesce(event_rollup.active_steps, 0),
    event_rollup.average_active_seconds
  from keys
  left join public.staff_profiles as profile on profile.user_id = keys.staff_id
  left join public.app_accounts as account on account.user_id = keys.staff_id
  left join public.departments as department on department.id = keys.department_id
  left join event_rollup on event_rollup.staff_id = keys.staff_id and event_rollup.department_id = keys.department_id
  left join current_load on current_load.staff_id = keys.staff_id and current_load.department_id = keys.department_id
  order by staff_name, department_name;
end;
$$;

revoke all on function public.admin_staff_performance_report(timestamptz, timestamptz, uuid, uuid, text) from public, anon;
grant execute on function public.admin_staff_performance_report(timestamptz, timestamptz, uuid, uuid, text) to authenticated;

create or replace function public.admin_production_delay_report(
  p_from date,
  p_to date,
  p_department_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  overdue_order_count bigint;
  delayed_step_count bigint;
  awaiting_review_count bigint;
  waiting_assignment_count bigint;
  waiting_reassignment_count bigint;
  average_active_seconds numeric;
  average_order_duration_days numeric;
  department_summary jsonb;
  delayed_steps jsonb;
  delays_by_date jsonb;
begin
  if auth.uid() is null or not public.is_app_admin() or not exists (
    select 1 from public.app_accounts as account
    where account.user_id = auth.uid() and account.role = 'admin'
      and account.is_active and account.account_status = 'active'
  ) then
    raise exception 'Only an active administrator can view production delay reports.'
      using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Choose a valid report date range.'
      using errcode = '22023';
  end if;

  select count(distinct job.source_id)
  into overdue_order_count
  from public.job_orders as job
  where job.due_date between p_from and p_to
    and job.due_date < current_date
    and job.status not in ('Completed', 'Cancelled', 'Done', 'Finished')
    and (
      p_department_id is null or exists (
        select 1 from public.order_steps as step
        where step.owner_id = job.owner_id
          and step.order_id = job.raw_data->>'id'
          and step.department_id = p_department_id
      )
    );

  select count(*)
  into delayed_step_count
  from public.order_steps as step
  join public.job_orders as job
    on job.owner_id = step.owner_id and job.raw_data->>'id' = step.order_id
  where job.due_date between p_from and p_to
    and job.due_date < current_date
    and job.status not in ('Completed', 'Cancelled', 'Done', 'Finished')
    and step.status in ('Pending', 'In Progress', 'Needs Redo')
    and (p_department_id is null or step.department_id = p_department_id);

  select count(*)
  into awaiting_review_count
  from public.order_steps as step
  join public.job_orders as job
    on job.owner_id = step.owner_id and job.raw_data->>'id' = step.order_id
  where job.due_date between p_from and p_to
    and step.status = 'Completed' and step.approved_at is null
    and (p_department_id is null or step.department_id = p_department_id);

  select count(*) filter (
      where exists (
        select 1 from public.order_step_assignment_history as history
        where history.order_step_id = step.id and history.new_staff_id is null
      )
    ),
    count(*) filter (
      where not exists (
        select 1 from public.order_step_assignment_history as history
        where history.order_step_id = step.id and history.new_staff_id is null
      )
    )
  into waiting_reassignment_count, waiting_assignment_count
  from public.order_steps as step
  join public.job_orders as job
    on job.owner_id = step.owner_id and job.raw_data->>'id' = step.order_id
  where job.due_date between p_from and p_to
    and step.assigned_staff_id is null
    and step.status in ('Pending', 'Needs Redo')
    and (p_department_id is null or step.department_id = p_department_id);

  select avg(per_step.active_seconds)::numeric
  into average_active_seconds
  from (
    select step.id as order_step_id,
      sum(extract(epoch from (closer.created_at - greatest(opener.created_at, p_from::timestamptz))))::numeric as active_seconds
    from public.activity_log as closer
    join public.order_steps as step
      on step.id = closer.order_step_id and step.owner_id = closer.owner_id
    join public.job_orders as job
      on job.owner_id = step.owner_id and job.raw_data->>'id' = step.order_id
    cross join lateral (
      select candidate.user_id, candidate.created_at
      from public.activity_log as candidate
      where candidate.owner_id = closer.owner_id
        and candidate.order_step_id = closer.order_step_id
        and candidate.action in ('step_started', 'step_resumed')
        and candidate.details->>'phase3_active_clock' = 'true'
        and candidate.created_at < closer.created_at
        and not exists (
          select 1 from public.activity_log as intervening
          where intervening.owner_id = closer.owner_id
            and intervening.order_step_id = closer.order_step_id
            and intervening.action in ('step_paused', 'step_completed', 'step_submitted_for_review')
            and intervening.created_at > candidate.created_at
            and intervening.created_at < closer.created_at
        )
      order by candidate.created_at desc, candidate.id desc
      limit 1
    ) as opener
    where closer.action in ('step_paused', 'step_completed', 'step_submitted_for_review')
      and closer.created_at::date between p_from and p_to
      and job.due_date between p_from and p_to
      and opener.user_id is not null
      and closer.created_at > opener.created_at
      and (p_department_id is null or step.department_id = p_department_id)
      and exists (
        select 1 from public.activity_log as submission
        where submission.owner_id = step.owner_id
          and submission.order_step_id = step.id
          and submission.action = 'step_submitted_for_review'
          and submission.created_at::date between p_from and p_to
      )
    group by step.id
  ) as per_step;

  select avg(job.completed_on - job.created_on)::numeric
  into average_order_duration_days
  from public.job_orders as job
  where job.completed_on between p_from and p_to
    and job.created_on is not null
    and job.completed_on is not null
    and job.completed_on >= job.created_on
    and job.status in ('Completed', 'Done', 'Finished')
    and (
      p_department_id is null or exists (
        select 1 from public.order_steps as step
        where step.owner_id = job.owner_id
          and step.order_id = job.raw_data->>'id'
          and step.department_id = p_department_id
      )
    );

  select coalesce(jsonb_agg(jsonb_build_object(
      'department_id', summary.department_id,
      'department_name', summary.department_name,
      'delayed_steps', summary.delayed_steps,
      'average_days_overdue', summary.average_days_overdue
    ) order by summary.delayed_steps desc, summary.department_name), '[]'::jsonb)
  into department_summary
  from (
    select step.department_id, department.name as department_name,
      count(*) as delayed_steps,
      avg(current_date - job.due_date)::numeric as average_days_overdue
    from public.order_steps as step
    join public.job_orders as job
      on job.owner_id = step.owner_id and job.raw_data->>'id' = step.order_id
    join public.departments as department on department.id = step.department_id
    where job.due_date between p_from and p_to
      and job.due_date < current_date
      and job.status not in ('Completed', 'Cancelled', 'Done', 'Finished')
      and step.status in ('Pending', 'In Progress', 'Needs Redo')
      and (p_department_id is null or step.department_id = p_department_id)
    group by step.department_id, department.name
  ) as summary;

  select coalesce(jsonb_agg(jsonb_build_object(
      'order_id', delayed.order_id,
      'order_number', delayed.order_number,
      'customer_name', delayed.customer_name,
      'due_date', delayed.due_date,
      'department_id', delayed.department_id,
      'department_name', delayed.department_name,
      'step_id', delayed.step_id,
      'step_status', delayed.step_status,
      'assigned_staff_id', delayed.assigned_staff_id,
      'staff_name', delayed.staff_name,
      'days_overdue', delayed.days_overdue
    ) order by delayed.due_date, delayed.order_number, delayed.step_id), '[]'::jsonb)
  into delayed_steps
  from (
    select job.raw_data->>'id' as order_id, job.order_number,
      job.customer_name, job.due_date, step.department_id,
      department.name as department_name, step.id as step_id, step.status as step_status,
      step.assigned_staff_id,
      coalesce(profile.display_name, 'Unassigned') as staff_name,
      current_date - job.due_date as days_overdue
    from public.order_steps as step
    join public.job_orders as job
      on job.owner_id = step.owner_id and job.raw_data->>'id' = step.order_id
    join public.departments as department on department.id = step.department_id
    left join public.staff_profiles as profile on profile.user_id = step.assigned_staff_id
    where job.due_date between p_from and p_to
      and job.due_date < current_date
      and job.status not in ('Completed', 'Cancelled', 'Done', 'Finished')
      and step.status in ('Pending', 'In Progress', 'Needs Redo')
      and (p_department_id is null or step.department_id = p_department_id)
  ) as delayed;

  select coalesce(jsonb_agg(jsonb_build_object(
      'date', grouped.due_date,
      'overdue_job_orders', grouped.overdue_orders
    ) order by grouped.due_date), '[]'::jsonb)
  into delays_by_date
  from (
    select job.due_date, count(distinct job.source_id) as overdue_orders
    from public.job_orders as job
    where job.due_date between p_from and p_to
      and job.due_date < current_date
      and job.status not in ('Completed', 'Cancelled', 'Done', 'Finished')
      and (
        p_department_id is null or exists (
          select 1 from public.order_steps as step
          where step.owner_id = job.owner_id
            and step.order_id = job.raw_data->>'id'
            and step.department_id = p_department_id
        )
      )
    group by job.due_date
  ) as grouped;

  return jsonb_build_object(
    'overdue_job_orders', coalesce(overdue_order_count, 0),
    'delayed_production_steps', coalesce(delayed_step_count, 0),
    'average_active_step_seconds', average_active_seconds,
    'average_completed_job_duration_days', average_order_duration_days,
    'jobs_waiting_quality_approval', coalesce(awaiting_review_count, 0),
    'jobs_waiting_assignment', coalesce(waiting_assignment_count, 0),
    'jobs_waiting_reassignment', coalesce(waiting_reassignment_count, 0),
    'department_bottlenecks', department_summary,
    'delayed_steps', delayed_steps,
    'delays_by_date', delays_by_date,
    'limitations', jsonb_build_array(
      'No individual production-step deadline exists; an overdue step means an open step on a Job Order past its due date.',
      'Department totals describe observed overdue work, not which department caused the delay.',
      'Active work time excludes explicitly recorded pauses; older work without start/stop events is not included.'
    )
  );
end;
$$;

revoke all on function public.admin_production_delay_report(date, date, uuid) from public, anon;
grant execute on function public.admin_production_delay_report(date, date, uuid) to authenticated;

notify pgrst, 'reload schema';
