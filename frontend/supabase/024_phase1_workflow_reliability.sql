-- Phase 1: workflow reliability for staff handover, reactivation, and department ownership.

alter table public.staff_assignment_history
  add column if not exists department_id uuid references public.departments(id) on delete restrict,
  add column if not exists previous_status text,
  add column if not exists current_status text;

create table if not exists public.staff_reactivation_history (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff_profiles(user_id) on delete restrict,
  reactivated_by uuid not null references auth.users(id) on delete restrict,
  previous_department_ids uuid[] not null default '{}'::uuid[],
  restored_department_ids uuid[] not null default '{}'::uuid[],
  reactivated_at timestamptz not null default now()
);

create table if not exists public.department_ownership_history (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments(id) on delete restrict,
  previous_staff_id uuid references public.staff_profiles(user_id) on delete restrict,
  new_staff_id uuid references public.staff_profiles(user_id) on delete restrict,
  effective_at timestamptz not null default now(),
  reason text not null,
  changed_by uuid not null references auth.users(id) on delete restrict
);

create index if not exists department_ownership_history_department_idx
  on public.department_ownership_history (department_id, effective_at desc);
create index if not exists staff_reactivation_history_staff_idx
  on public.staff_reactivation_history (staff_id, reactivated_at desc);

alter table public.staff_reactivation_history enable row level security;
alter table public.department_ownership_history enable row level security;

drop policy if exists "Admins read staff reactivation history" on public.staff_reactivation_history;
create policy "Admins read staff reactivation history" on public.staff_reactivation_history
  for select to authenticated
  using (public.is_app_admin());

drop policy if exists "Admins read department ownership history" on public.department_ownership_history;
create policy "Admins read department ownership history" on public.department_ownership_history
  for select to authenticated
  using (public.is_app_admin());

create or replace function public.execute_staff_handover(
  p_previous_staff_id uuid,
  p_new_staff_id uuid,
  p_reason text,
  p_admin_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_handover_id uuid := gen_random_uuid();
  transferred_count integer := 0;
  completed_count integer := 0;
  source_name text;
  replacement_name text;
  affected_owner_id uuid;
  department_row record;
begin
  if p_previous_staff_id is null or p_new_staff_id is null or p_previous_staff_id = p_new_staff_id then
    raise exception 'Choose a different replacement staff member.' using errcode = '23514';
  end if;
  if p_reason <> 'resigned' then
    raise exception 'Choose a valid reassignment reason.' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.app_accounts
    where user_id = p_admin_id and role = 'admin' and account_status = 'active'
  ) then
    raise exception 'Only an active administrator can complete a handover.' using errcode = '42501';
  end if;

  select profile.display_name into source_name
  from public.staff_profiles as profile
  join public.app_accounts as account on account.user_id = profile.user_id
  where profile.user_id = p_previous_staff_id
    and profile.is_active
    and account.account_status = 'active'
  for update of profile;
  if not found then
    raise exception 'The previous staff account is not active.' using errcode = '23514';
  end if;

  select profile.display_name into replacement_name
  from public.staff_profiles as profile
  join public.app_accounts as account on account.user_id = profile.user_id
  where profile.user_id = p_new_staff_id
    and profile.is_active
    and account.role = 'staff'
    and account.account_status = 'active'
  for update of profile;
  if not found then
    raise exception 'The replacement must be an active staff account.' using errcode = '23514';
  end if;

  perform 1
  from public.order_steps
  where assigned_staff_id = p_previous_staff_id
    and status in ('Pending', 'In Progress', 'Needs Redo')
  for update;

  select count(*) into completed_count
  from public.order_steps
  where assigned_staff_id = p_previous_staff_id
    and status in ('Completed', 'Done');

  with reassigned as (
    update public.order_steps
    set assigned_staff_id = p_new_staff_id,
        updated_at = now()
    where assigned_staff_id = p_previous_staff_id
      and status in ('Pending', 'In Progress', 'Needs Redo')
    returning id, owner_id, order_id, order_number, department_id, status
  ), history as (
    insert into public.staff_assignment_history (
      handover_id, owner_id, order_step_id, order_id, department_id,
      previous_staff_id, new_staff_id, reassignment_reason, reassigned_by,
      previous_status, current_status
    )
    select v_handover_id, owner_id, id, order_id, department_id,
      p_previous_staff_id, p_new_staff_id, p_reason, p_admin_id,
      status, status
    from reassigned
    returning owner_id, order_step_id, order_id
  ), logged as (
    insert into public.activity_log (owner_id, user_id, order_id, order_step_id, action, details)
    select history.owner_id, p_admin_id, history.order_id, history.order_step_id,
      'staff_reassigned',
      jsonb_build_object(
        'handover_id', v_handover_id,
        'previous_staff_id', p_previous_staff_id,
        'new_staff_id', p_new_staff_id,
        'reason', p_reason,
        'transferred_statuses', jsonb_build_array('Pending', 'In Progress', 'Needs Redo')
      )
    from history
  )
  select count(*) into transferred_count
  from public.staff_assignment_history
  where handover_id = v_handover_id;

  for department_row in
    select distinct assignment.department_id
    from public.staff_departments as assignment
    where assignment.staff_id = p_previous_staff_id
  loop
    if exists (
      select 1
      from public.staff_departments as other_assignment
      where other_assignment.department_id = department_row.department_id
        and other_assignment.staff_id not in (p_previous_staff_id, p_new_staff_id)
    ) then
      raise exception 'Department ownership conflicts with another active staff member.'
        using errcode = '23505';
    end if;

    delete from public.staff_departments
    where staff_id = p_previous_staff_id
      and department_id = department_row.department_id;

    insert into public.staff_departments (staff_id, department_id)
    select p_new_staff_id, department_row.department_id
    where not exists (
      select 1
      from public.staff_departments
      where staff_id = p_new_staff_id
        and department_id = department_row.department_id
    );

    insert into public.department_ownership_history (
      department_id, previous_staff_id, new_staff_id, reason, changed_by
    ) values (
      department_row.department_id, p_previous_staff_id, p_new_staff_id,
      'Staff resignation handover', p_admin_id
    );
  end loop;

  update public.staff_profiles
  set is_active = false
  where user_id = p_previous_staff_id;

  update public.app_accounts
  set is_active = false,
      account_status = 'resigned',
      status_changed_at = now(),
      updated_at = now()
  where user_id = p_previous_staff_id;

  for affected_owner_id in
    select distinct owner_id
    from public.staff_assignment_history
    where handover_id = v_handover_id
  loop
    insert into public.notifications (owner_id, user_id, message)
    values (
      affected_owner_id,
      p_new_staff_id,
      format('%s unfinished job order%s transferred from %s, including any Needs Redo work.',
        transferred_count,
        case when transferred_count = 1 then '' else 's' end,
        coalesce(source_name, 'a former staff member')
      )
    );
  end loop;

  return jsonb_build_object(
    'handover_id', v_handover_id,
    'transferred_count', transferred_count,
    'completed_excluded_count', completed_count,
    'previous_staff_name', coalesce(source_name, ''),
    'replacement_staff_name', coalesce(replacement_name, '')
  );
end;
$$;

revoke all on function public.execute_staff_handover(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.execute_staff_handover(uuid, uuid, text, uuid) to service_role;

create or replace function public.preview_reactivate_staff(
  p_staff_id uuid,
  p_admin_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_previous_department_ids uuid[];
  v_current_department_ids uuid[];
begin
  if not exists (
    select 1
    from public.app_accounts
    where user_id = p_admin_id
      and role = 'admin'
      and account_status = 'active'
  ) then
    raise exception 'Only administrators can preview staff reactivation.' using errcode = '42501';
  end if;

  select coalesce(restored_department_ids, '{}'::uuid[])
  into v_previous_department_ids
  from public.staff_reactivation_history
  where staff_id = p_staff_id
  order by reactivated_at desc
  limit 1;

  v_previous_department_ids := coalesce(v_previous_department_ids, '{}'::uuid[]);

  select coalesce(array_agg(distinct department_id), '{}'::uuid[])
  into v_current_department_ids
  from public.staff_departments
  where staff_id = p_staff_id;

  return jsonb_build_object(
    'previous_department_ids', v_previous_department_ids,
    'current_department_ids', v_current_department_ids
  );
end;
$$;

revoke all on function public.preview_reactivate_staff(uuid, uuid) from public, anon, authenticated;
grant execute on function public.preview_reactivate_staff(uuid, uuid) to service_role;

create or replace function public.reactivate_staff_account(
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
  previous_department_ids uuid[];
  department_id uuid;
  conflict_name text;
begin
  if not exists (
    select 1
    from public.app_accounts
    where user_id = p_admin_id
      and role = 'admin'
      and account_status = 'active'
  ) then
    raise exception 'Only an active administrator can reactivate an account.' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.app_accounts
    where user_id = p_staff_id
      and role = 'staff'
      and account_status in ('inactive', 'resigned')
  ) then
    raise exception 'This staff account is not eligible for reactivation.' using errcode = '23514';
  end if;

  if coalesce(array_length(p_department_ids, 1), 0) = 0 then
    raise exception 'Select at least one department before reactivating a staff account.'
      using errcode = '23514';
  end if;

  select coalesce(array_agg(distinct staff_departments.department_id), '{}'::uuid[])
  into previous_department_ids
  from public.staff_departments
  where staff_id = p_staff_id;

  foreach department_id in array coalesce(p_department_ids, '{}'::uuid[])
  loop
    select department.name into conflict_name
    from public.staff_departments as assignment
    join public.departments as department on department.id = assignment.department_id
    where assignment.department_id = department_id
      and assignment.staff_id <> p_staff_id
    limit 1;

    if conflict_name is not null then
      raise exception 'Department conflict: % is already owned by another active staff member.', conflict_name
        using errcode = '23505';
    end if;

    if not exists (
      select 1 from public.departments
      where id = department_id and is_active
    ) then
      raise exception 'One or more selected departments are inactive or unavailable.'
        using errcode = '23514';
    end if;
  end loop;

  delete from public.staff_departments where staff_id = p_staff_id;

  insert into public.staff_departments (staff_id, department_id)
  select p_staff_id, distinct_department_id
  from (
    select distinct department_id as distinct_department_id
    from unnest(coalesce(p_department_ids, '{}'::uuid[])) as selected(department_id)
  ) selected_departments;

  foreach department_id in array coalesce(p_department_ids, '{}'::uuid[])
  loop
    insert into public.department_ownership_history (
      department_id, previous_staff_id, new_staff_id, reason, changed_by
    ) values (
      department_id, null, p_staff_id, 'Staff account reactivation', p_admin_id
    );
  end loop;

  insert into public.staff_reactivation_history (
    staff_id, reactivated_by, previous_department_ids, restored_department_ids
  ) values (
    p_staff_id, p_admin_id, previous_department_ids,
    coalesce(p_department_ids, '{}'::uuid[])
  );

  update public.staff_profiles
  set is_active = true
  where user_id = p_staff_id;

  update public.app_accounts
  set is_active = true,
      account_status = 'active',
      failed_login_attempts = 0,
      last_failed_login_at = null,
      status_changed_at = now(),
      updated_at = now()
  where user_id = p_staff_id;

  return jsonb_build_object(
    'reactivated', true,
    'restored_department_ids', coalesce(p_department_ids, '{}'::uuid[])
  );
end;
$$;

revoke all on function public.reactivate_staff_account(uuid, uuid[], uuid) from public, anon;
revoke all on function public.reactivate_staff_account(uuid, uuid[], uuid) from authenticated;
grant execute on function public.reactivate_staff_account(uuid, uuid[], uuid) to service_role;

notify pgrst, 'reload schema';
