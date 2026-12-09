-- Adds explicit account states and an immutable staff handover trail.
-- Run after 021_shared_workspace_access.sql.

alter table public.app_accounts
  add column if not exists account_status text,
  add column if not exists failed_login_attempts integer not null default 0,
  add column if not exists last_failed_login_at timestamptz,
  add column if not exists status_changed_at timestamptz not null default now();

update public.app_accounts
set account_status = case when is_active then 'active' else 'inactive' end
where account_status is null;

alter table public.app_accounts
  alter column account_status set default 'active',
  alter column account_status set not null;

alter table public.app_accounts
  drop constraint if exists app_accounts_account_status_check;
alter table public.app_accounts
  add constraint app_accounts_account_status_check
  check (account_status in ('active', 'inactive', 'resigned'));
alter table public.app_accounts
  drop constraint if exists app_accounts_failed_login_attempts_check;
alter table public.app_accounts
  add constraint app_accounts_failed_login_attempts_check
  check (failed_login_attempts >= 0);

alter table public.job_orders
  add column if not exists assigned_secretary_id uuid references public.app_accounts(user_id) on delete restrict;
create index if not exists job_orders_assigned_secretary_status_idx
  on public.job_orders (assigned_secretary_id, status);

create table if not exists public.staff_assignment_history (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete restrict,
  order_step_id uuid not null references public.order_steps(id) on delete restrict,
  order_id text not null,
  previous_staff_id uuid not null references public.staff_profiles(user_id) on delete restrict,
  new_staff_id uuid not null references public.staff_profiles(user_id) on delete restrict,
  reassignment_reason text not null check (reassignment_reason = 'resigned'),
  reassigned_by uuid not null references auth.users(id) on delete restrict,
  reassigned_at timestamptz not null default now(),
  unique (handover_id, order_step_id)
);

create index if not exists staff_assignment_history_step_idx
  on public.staff_assignment_history (order_step_id, reassigned_at desc);
create index if not exists staff_assignment_history_previous_staff_idx
  on public.staff_assignment_history (previous_staff_id, reassigned_at desc);

create table if not exists public.account_handover_history (
  id uuid primary key default gen_random_uuid(),
  previous_account_id uuid not null references public.app_accounts(user_id) on delete restrict,
  replacement_account_id uuid not null references public.app_accounts(user_id) on delete restrict,
  account_role text not null check (account_role = 'secretary'),
  reassignment_reason text not null check (reassignment_reason = 'resigned'),
  reassigned_by uuid not null references auth.users(id) on delete restrict,
  reassigned_at timestamptz not null default now(),
  check (previous_account_id <> replacement_account_id)
);

create index if not exists account_handover_history_previous_account_idx
  on public.account_handover_history (previous_account_id, reassigned_at desc);

create table if not exists public.secretary_job_order_assignment_history (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete restrict,
  job_order_number text not null,
  previous_secretary_id uuid not null references public.app_accounts(user_id) on delete restrict,
  new_secretary_id uuid not null references public.app_accounts(user_id) on delete restrict,
  reassigned_by uuid not null references auth.users(id) on delete restrict,
  reassigned_at timestamptz not null default now(),
  unique (handover_id, owner_id, job_order_number)
);

create index if not exists secretary_job_order_assignment_history_order_idx
  on public.secretary_job_order_assignment_history (owner_id, job_order_number, reassigned_at desc);

alter table public.staff_assignment_history enable row level security;
alter table public.account_handover_history enable row level security;
alter table public.secretary_job_order_assignment_history enable row level security;

drop policy if exists "Admins read staff assignment history" on public.staff_assignment_history;
create policy "Admins read staff assignment history" on public.staff_assignment_history
  for select to authenticated
  using (public.is_app_admin());

drop policy if exists "Admins read account handover history" on public.account_handover_history;
create policy "Admins read account handover history" on public.account_handover_history
  for select to authenticated
  using (public.is_app_admin());

drop policy if exists "Admins read secretary job order history" on public.secretary_job_order_assignment_history;
create policy "Admins read secretary job order history" on public.secretary_job_order_assignment_history
  for select to authenticated
  using (public.is_app_admin());

-- Keep the normalized job-order table synchronized with the Secretary recorded
-- in the shared workspace document. If an older order has no secretary yet,
-- the current default active secretary receives it during this first migration.
create or replace function public.sync_workspace_tables()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_default_secretary_id uuid;
begin
  select account.user_id into v_default_secretary_id
  from public.app_accounts as account
  left join public.app_workspace_registry as registry on registry.workspace_key = 'main'
  where account.role = 'secretary'
    and account.account_status = 'active'
  order by case when account.user_id = registry.owner_id then 0 else 1 end,
           account.created_at,
           account.user_id
  limit 1;

  delete from public.job_order_department_steps where owner_id = new.owner_id;
  delete from public.job_order_items where owner_id = new.owner_id;
  delete from public.job_orders where owner_id = new.owner_id;
  delete from public.customers where owner_id = new.owner_id;
  delete from public.activity_logs where owner_id = new.owner_id;

  with customer_orders as (
    select value, coalesce(value->>'number', '') as job_order_number,
      row_number() over (partition by coalesce(value->>'number', '') order by coalesce(value->>'id', '')) as duplicate_position
    from jsonb_array_elements(coalesce(new.data->'orders', '[]'::jsonb))
  )
  insert into public.customers (owner_id, job_order_number, name, phone, email, address, raw_data)
  select new.owner_id,
    case when duplicate_position = 1 then job_order_number else job_order_number || '-TEMP-' || duplicate_position end,
    coalesce(value->>'customerName', ''), coalesce(value->>'customerPhone', ''),
    coalesce(value->>'customerEmail', ''), coalesce(value->>'customerAddress', ''),
    jsonb_build_object('customer_id', coalesce(value->>'customerId', ''), 'job_order_number', job_order_number)
  from customer_orders
  where nullif(job_order_number, '') is not null
    and nullif(value->>'customerName', '') is not null;

  with order_rows as (
    select value, coalesce(value->>'number', '') as job_order_number,
      row_number() over (partition by coalesce(value->>'number', '') order by coalesce(value->>'id', '')) as duplicate_position
    from jsonb_array_elements(coalesce(new.data->'orders', '[]'::jsonb))
  )
  insert into public.job_orders (
    owner_id, job_order_number, customer_source_id, customer_name, service, description,
    status, priority, payment_status, total, deposit, due_date, current_department,
    created_on, completed_on, assigned_secretary_id, raw_data
  )
  select new.owner_id,
    case when duplicate_position = 1 then job_order_number else job_order_number || '-TEMP-' || duplicate_position end,
    nullif(value->>'customerId', ''), coalesce(value->>'customerName', ''),
    coalesce(value->>'service', ''), coalesce(value->>'description', ''),
    coalesce(value->>'status', 'New'), coalesce(value->>'priority', 'Normal'),
    coalesce(value->>'paymentStatus', 'Unpaid'), coalesce(nullif(value->>'total', '')::numeric, 0),
    coalesce(nullif(value->>'deposit', '')::numeric, 0), nullif(value->>'dueDate', '')::date,
    nullif(value->>'currentDepartment', ''), nullif(value->>'createdAt', '')::date,
    nullif(value->>'completedAt', '')::date,
    coalesce(nullif(value->>'assignedSecretaryId', '')::uuid, v_default_secretary_id),
    value
  from order_rows;

  insert into public.job_order_items (owner_id, order_source_id, item_index, quantity, unit, item)
  select new.owner_id, coalesce(order_data.value->>'id', order_data.value->>'number'), item_data.ordinality::integer,
    coalesce(nullif(item_data.value->>'quantity', '')::numeric, 0), coalesce(item_data.value->>'unit', ''), coalesce(item_data.value->>'item', '')
  from jsonb_array_elements(coalesce(new.data->'orders', '[]'::jsonb)) as order_data(value)
  cross join lateral jsonb_array_elements(coalesce(order_data.value->'lineItems', '[]'::jsonb)) with ordinality as item_data(value, ordinality);

  insert into public.job_order_department_steps (owner_id, order_source_id, department, step_position, step_status, proof_urls)
  select new.owner_id, coalesce(order_data.value->>'id', order_data.value->>'number'), department_data.value, department_data.ordinality::integer,
    case when coalesce(order_data.value->'completedDepartments', '[]'::jsonb) ? department_data.value then 'Completed'
         when order_data.value->>'currentDepartment' = department_data.value then 'Current'
         else 'Upcoming' end,
    coalesce(order_data.value->'departmentProofs'->department_data.value, '[]'::jsonb)
  from jsonb_array_elements(coalesce(new.data->'orders', '[]'::jsonb)) as order_data(value)
  cross join lateral jsonb_array_elements_text(coalesce(order_data.value->'assignedDepartments', '[]'::jsonb)) with ordinality as department_data(value, ordinality);

  insert into public.activity_logs (owner_id, source_id, message, activity_date, raw_data)
  select new.owner_id, coalesce(value->>'id', md5(value::text)), coalesce(value->>'message', ''), nullif(value->>'date', '')::date, value
  from jsonb_array_elements(coalesce(new.data->'activity', '[]'::jsonb));

  insert into public.workspace_settings (owner_id, data, updated_at)
  values (new.owner_id, coalesce(new.data->'settings', '{}'::jsonb), now())
  on conflict (owner_id) do update set data = excluded.data, updated_at = excluded.updated_at;
  return new;
end;
$$;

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

  select display_name into source_name
  from public.staff_profiles
  where user_id = p_previous_staff_id and is_active
  for update;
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

  -- Lock the source's transferable work before changing any assignment.
  perform 1
  from public.order_steps
  where assigned_staff_id = p_previous_staff_id
    and status in ('Pending', 'In Progress')
  for update;

  select count(*) into completed_count
  from public.order_steps
  where assigned_staff_id = p_previous_staff_id
    and status = 'Completed';

  with reassigned as (
    update public.order_steps
    set assigned_staff_id = p_new_staff_id,
        updated_at = now()
    where assigned_staff_id = p_previous_staff_id
      and status in ('Pending', 'In Progress')
    returning id, owner_id, order_id, order_number, department_id, status
  ), history as (
    insert into public.staff_assignment_history (
      handover_id, owner_id, order_step_id, order_id, previous_staff_id, new_staff_id,
      reassignment_reason, reassigned_by
    )
    select v_handover_id, owner_id, id, order_id, p_previous_staff_id, p_new_staff_id,
      p_reason, p_admin_id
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
        'reason', p_reason
      )
    from history
    returning id
  )
  select count(*) into transferred_count from history;

  -- Department ownership is part of the authorization model: move it atomically.
  update public.staff_departments
  set staff_id = p_new_staff_id
  where staff_id = p_previous_staff_id;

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
    where staff_assignment_history.handover_id = v_handover_id
  loop
    insert into public.notifications (owner_id, user_id, message)
    values (
      affected_owner_id,
      p_new_staff_id,
      format('%s job order%s transferred from %s.', transferred_count,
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

create or replace function public.execute_secretary_handover(
  p_previous_secretary_id uuid,
  p_new_secretary_id uuid,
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
  workspace_owner_id uuid;
begin
  if p_previous_secretary_id is null or p_new_secretary_id is null or p_previous_secretary_id = p_new_secretary_id then
    raise exception 'Choose a different replacement secretary.' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.app_accounts
    where user_id = p_admin_id and role = 'admin' and account_status = 'active'
  ) then
    raise exception 'Only an active administrator can complete a handover.' using errcode = '42501';
  end if;

  select display_name into source_name
  from public.app_accounts
  where user_id = p_previous_secretary_id
    and role = 'secretary'
    and account_status = 'active'
  for update;
  if not found then
    raise exception 'The previous secretary account is not active.' using errcode = '23514';
  end if;

  select display_name into replacement_name
  from public.app_accounts
  where user_id = p_new_secretary_id
    and role = 'secretary'
    and account_status = 'active'
  for update;
  if not found then
    raise exception 'The replacement must be an active secretary account.' using errcode = '23514';
  end if;

  perform 1
  from public.job_orders
  where assigned_secretary_id = p_previous_secretary_id
    and status not in ('Completed', 'Cancelled')
  for update;

  select count(*) into completed_count
  from public.job_orders
  where assigned_secretary_id = p_previous_secretary_id
    and status = 'Completed';

  with transferred as (
    update public.job_orders
    set assigned_secretary_id = p_new_secretary_id
    where assigned_secretary_id = p_previous_secretary_id
      and status not in ('Completed', 'Cancelled')
    returning owner_id, job_order_number, raw_data
  ), history as (
    insert into public.secretary_job_order_assignment_history (
      handover_id, owner_id, job_order_number, previous_secretary_id, new_secretary_id, reassigned_by
    )
    select v_handover_id, owner_id, job_order_number, p_previous_secretary_id, p_new_secretary_id, p_admin_id
    from transferred
    returning owner_id, job_order_number
  ), logged as (
    insert into public.activity_log (owner_id, user_id, order_id, action, details)
    select history.owner_id, p_admin_id, history.job_order_number, 'secretary_reassigned',
      jsonb_build_object(
        'handover_id', v_handover_id,
        'previous_secretary_id', p_previous_secretary_id,
        'new_secretary_id', p_new_secretary_id,
        'reason', 'resigned'
      )
    from history
    returning id
  )
  select count(*) into transferred_count from history;

  select owner_id into workspace_owner_id
  from public.app_workspace_registry
  where workspace_key = 'main';
  update public.app_workspaces as workspace
  set data = jsonb_set(
    workspace.data,
    '{orders}',
    coalesce((
      select jsonb_agg(
        case
          when coalesce(order_data.value->>'status', 'New') not in ('Completed', 'Cancelled')
            and (nullif(order_data.value->>'assignedSecretaryId', '') is null
              or order_data.value->>'assignedSecretaryId' = p_previous_secretary_id::text)
          then jsonb_set(order_data.value, '{assignedSecretaryId}', to_jsonb(p_new_secretary_id::text), true)
          else order_data.value
        end
      )
      from jsonb_array_elements(coalesce(workspace.data->'orders', '[]'::jsonb)) as order_data(value)
    ), '[]'::jsonb),
    true
  )
  where workspace.owner_id = workspace_owner_id;

  insert into public.account_handover_history (
    previous_account_id, replacement_account_id, account_role, reassignment_reason, reassigned_by
  ) values (
    p_previous_secretary_id, p_new_secretary_id, 'secretary', 'resigned', p_admin_id
  );

  update public.app_accounts
  set is_active = false,
      account_status = 'resigned',
      status_changed_at = now(),
      updated_at = now()
  where user_id = p_previous_secretary_id;

  workspace_owner_id := coalesce(workspace_owner_id, p_admin_id);
  insert into public.notifications (owner_id, user_id, message)
  values (workspace_owner_id, p_new_secretary_id, format('Secretary handover received from %s.', source_name));

  return jsonb_build_object(
    'previous_secretary_name', coalesce(source_name, ''),
    'replacement_secretary_name', coalesce(replacement_name, ''),
    'transferred_count', transferred_count,
    'completed_excluded_count', completed_count
  );
end;
$$;

revoke all on function public.execute_secretary_handover(uuid, uuid, uuid) from public, anon, authenticated;

-- Backfill every existing open order to the current default active Secretary.
-- The same update invokes sync_workspace_tables, which writes the new field to
-- normalized job_orders without changing Completed or Cancelled records.
with default_secretary as (
  select account.user_id
  from public.app_accounts as account
  left join public.app_workspace_registry as registry on registry.workspace_key = 'main'
  where account.role = 'secretary'
    and account.account_status = 'active'
  order by case when account.user_id = registry.owner_id then 0 else 1 end,
           account.created_at,
           account.user_id
  limit 1
), shared_workspace as (
  select owner_id from public.app_workspace_registry where workspace_key = 'main'
)
update public.app_workspaces as workspace
set data = jsonb_set(
  workspace.data,
  '{orders}',
  coalesce((
    select jsonb_agg(
      case
        when coalesce(order_data.value->>'status', 'New') not in ('Completed', 'Cancelled')
          and nullif(order_data.value->>'assignedSecretaryId', '') is null
        then jsonb_set(order_data.value, '{assignedSecretaryId}', to_jsonb(default_secretary.user_id::text), true)
        else order_data.value
      end
    )
    from jsonb_array_elements(coalesce(workspace.data->'orders', '[]'::jsonb)) as order_data(value)
  ), '[]'::jsonb),
  true
)
from default_secretary, shared_workspace
where workspace.owner_id = shared_workspace.owner_id;

notify pgrst, 'reload schema';
