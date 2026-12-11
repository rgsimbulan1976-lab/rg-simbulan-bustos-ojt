-- Run after 030_auto_advance_completed_order_steps.sql.
-- Adds a guarded, administrator-only permanent deletion flow for Secretary accounts.

alter table public.proofs
  add column if not exists uploaded_by_name text;

update public.proofs as proof
set uploaded_by_name = coalesce(nullif(account.display_name, ''), account.email)
from public.app_accounts as account
where account.user_id = proof.uploaded_by
  and proof.uploaded_by_name is null;

alter table public.proofs
  alter column uploaded_by drop not null,
  drop constraint if exists proofs_uploaded_by_fkey;

alter table public.proofs
  add constraint proofs_uploaded_by_fkey
  foreign key (uploaded_by) references auth.users(id) on delete set null;

-- An explicit JSON null means "unassigned"; only legacy orders without this
-- property fall back to the default active Secretary.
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
    case
      when value ? 'assignedSecretaryId' then nullif(value->>'assignedSecretaryId', '')::uuid
      else v_default_secretary_id
    end,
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

create or replace function public.permanently_delete_secretary_account(
  p_user_id uuid,
  p_admin_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  target_account public.app_accounts%rowtype;
  history_table text;
  disabled_history_triggers text[] := array[]::text[];
  fk_reference record;
  has_reference boolean;
  owns_workspace boolean;
  pending_orders integer := 0;
begin
  if p_user_id is null or p_admin_id is null or p_user_id = p_admin_id then
    raise exception 'Choose a different Secretary account to delete.'
      using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.app_accounts
    where user_id = p_admin_id
      and role = 'admin'
      and is_active
      and account_status = 'active'
  ) then
    raise exception 'An active administrator is required.'
      using errcode = '42501';
  end if;

  select * into target_account
  from public.app_accounts
  where user_id = p_user_id
  for update;

  if not found or target_account.role <> 'secretary' then
    raise exception 'The selected account is not a Secretary account.'
      using errcode = '23514';
  end if;

  if target_account.is_active or target_account.account_status = 'active' then
    raise exception 'Deactivate or resign the Secretary account before permanently deleting it.'
      using errcode = '23514';
  end if;

  select exists (
    select 1
    from public.job_orders
    where assigned_secretary_id = p_user_id
      and status not in ('Completed', 'Cancelled')
  ) into has_reference;

  if has_reference then
    raise exception 'Hand over all active Job Orders before permanently deleting this account.'
      using errcode = '23514';
  end if;

  select exists (
    select 1
    from public.app_workspaces as workspace
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(workspace.data->'orders') = 'array'
        then workspace.data->'orders'
        else '[]'::jsonb
      end
    ) as order_data(value)
    where order_data.value->>'assignedSecretaryId' = p_user_id::text
      and coalesce(order_data.value->>'status', 'New') not in ('Completed', 'Cancelled')
  ) into has_reference;

  if has_reference then
    raise exception 'Hand over all active Job Orders before permanently deleting this account.'
      using errcode = '23514';
  end if;

  select exists (
    select 1 from public.app_workspaces where owner_id = p_user_id
  ) into owns_workspace;

  if owns_workspace and exists (
    select 1 from public.app_workspaces where owner_id = p_admin_id
  ) then
    raise exception 'The administrator already owns a separate workspace. Consolidate workspaces before deleting this Secretary.'
      using errcode = '23514';
  end if;

  if owns_workspace then
    delete from public.job_order_department_steps where owner_id = p_user_id;
    delete from public.job_order_items where owner_id = p_user_id;
    delete from public.job_orders where owner_id = p_user_id;
    delete from public.customers where owner_id = p_user_id;
    delete from public.activity_logs where owner_id = p_user_id;
    delete from public.workspace_settings where owner_id = p_user_id;
  elsif exists (
    select 1 from public.workspace_settings where owner_id = p_user_id
  ) and exists (
    select 1 from public.workspace_settings where owner_id = p_admin_id
  ) then
    raise exception 'The administrator already owns separate workspace settings. Consolidate them before deleting this Secretary.'
      using errcode = '23514';
  end if;

  foreach history_table in array array[
    'order_step_assignment_history',
    'staff_assignment_history',
    'department_ownership_history',
    'staff_reactivation_history',
    'account_handover_history',
    'secretary_job_order_assignment_history'
  ]
  loop
    if to_regclass('public.' || history_table) is not null
       and exists (
         select 1 from pg_trigger
         where tgrelid = to_regclass('public.' || history_table)
           and tgname = 'accountability_history_immutable'
           and not tgisinternal
           and tgenabled <> 'D'
       ) then
      execute format('alter table public.%I disable trigger accountability_history_immutable', history_table);
      disabled_history_triggers := array_append(disabled_history_triggers, history_table);
    end if;
  end loop;

  for fk_reference in
    select namespace.nspname as schema_name,
           relation.relname as table_name,
           attribute.attname as column_name
    from pg_constraint as constraint_row
    join pg_class as relation on relation.oid = constraint_row.conrelid
    join pg_namespace as namespace on namespace.oid = relation.relnamespace
    join pg_attribute as attribute
      on attribute.attrelid = relation.oid
     and attribute.attnum = constraint_row.conkey[1]
    where constraint_row.contype = 'f'
      and constraint_row.confrelid = 'auth.users'::regclass
      and array_length(constraint_row.conkey, 1) = 1
      and attribute.attname = 'owner_id'
      and namespace.nspname = 'public'
  loop
    execute format(
      'update %I.%I set %I = $1 where %I = $2',
      fk_reference.schema_name,
      fk_reference.table_name,
      fk_reference.column_name,
      fk_reference.column_name
    ) using p_admin_id, p_user_id;
  end loop;

  update public.app_workspaces as workspace
  set data = jsonb_set(
        coalesce(workspace.data, '{}'::jsonb),
        '{orders}',
        coalesce((
          select jsonb_agg(
            case
              when order_data.value->>'assignedSecretaryId' = p_user_id::text
                then jsonb_set(order_data.value, '{assignedSecretaryId}', 'null'::jsonb, true)
              else order_data.value
            end
            order by order_data.ordinality
          )
          from jsonb_array_elements(
            case when jsonb_typeof(workspace.data->'orders') = 'array'
              then workspace.data->'orders'
              else '[]'::jsonb
            end
          ) with ordinality as order_data(value, ordinality)
        ), '[]'::jsonb),
        true
      ),
      updated_at = now()
  where (owns_workspace and workspace.owner_id = p_admin_id)
     or (
       jsonb_typeof(workspace.data->'orders') = 'array'
       and workspace.data->'orders' @> jsonb_build_array(
         jsonb_build_object('assignedSecretaryId', p_user_id::text)
       )
     );

  if to_regclass('public.app_workspace_merge_backups') is not null then
    execute $statement$
      update public.app_workspace_merge_backups as backup
      set data = jsonb_set(
        coalesce(backup.data, '{}'::jsonb),
        '{orders}',
        coalesce((
          select jsonb_agg(
            case
              when order_data.value->>'assignedSecretaryId' = $1::text
                then jsonb_set(order_data.value, '{assignedSecretaryId}', 'null'::jsonb, true)
              else order_data.value
            end
            order by order_data.ordinality
          )
          from jsonb_array_elements(
            case when jsonb_typeof(backup.data->'orders') = 'array'
              then backup.data->'orders'
              else '[]'::jsonb
            end
          ) with ordinality as order_data(value, ordinality)
        ), '[]'::jsonb),
        true
      )
    $statement$ using p_user_id;
  end if;

  update public.job_orders
  set assigned_secretary_id = null
  where assigned_secretary_id = p_user_id;

  update public.proofs
  set uploaded_by_name = coalesce(nullif(uploaded_by_name, ''), nullif(target_account.display_name, ''), target_account.email),
      uploaded_by = null
  where uploaded_by = p_user_id;

  if to_regclass('public.order_step_assignment_history') is not null then
    execute $statement$
      delete from public.order_step_assignment_history
      where previous_staff_id = $1 or new_staff_id = $1 or changed_by = $1
    $statement$ using p_user_id;
  end if;
  if to_regclass('public.staff_assignment_history') is not null then
    execute $statement$
      delete from public.staff_assignment_history
      where previous_staff_id = $1 or new_staff_id = $1 or reassigned_by = $1
    $statement$ using p_user_id;
  end if;
  if to_regclass('public.department_ownership_history') is not null then
    execute $statement$
      delete from public.department_ownership_history
      where previous_staff_id = $1 or new_staff_id = $1 or changed_by = $1
    $statement$ using p_user_id;
  end if;
  if to_regclass('public.staff_reactivation_history') is not null then
    execute $statement$
      delete from public.staff_reactivation_history
      where staff_id = $1 or reactivated_by = $1
    $statement$ using p_user_id;
  end if;
  if to_regclass('public.account_handover_history') is not null then
    execute $statement$
      delete from public.account_handover_history
      where previous_account_id = $1 or replacement_account_id = $1 or reassigned_by = $1
    $statement$ using p_user_id;
  end if;
  if to_regclass('public.secretary_job_order_assignment_history') is not null then
    execute $statement$
      delete from public.secretary_job_order_assignment_history
      where previous_secretary_id = $1 or new_secretary_id = $1 or reassigned_by = $1
    $statement$ using p_user_id;
  end if;
  if to_regclass('public.overdue_alert_history') is not null then
    execute 'delete from public.overdue_alert_history where recipient_id = $1'
      using p_user_id;
  end if;

  foreach history_table in array disabled_history_triggers
  loop
    execute format('alter table public.%I enable trigger accountability_history_immutable', history_table);
  end loop;

  for fk_reference in
    select namespace.nspname as schema_name,
           relation.relname as table_name,
           attribute.attname as column_name
    from pg_constraint as constraint_row
    join pg_class as relation on relation.oid = constraint_row.conrelid
    join pg_namespace as namespace on namespace.oid = relation.relnamespace
    join pg_attribute as attribute
      on attribute.attrelid = relation.oid
     and attribute.attnum = constraint_row.conkey[1]
    where constraint_row.contype = 'f'
      and constraint_row.confrelid in ('auth.users'::regclass, 'public.app_accounts'::regclass)
      and constraint_row.confdeltype in ('a', 'r')
      and array_length(constraint_row.conkey, 1) = 1
      and namespace.nspname = 'public'
  loop
    execute format(
      'select exists (select 1 from %I.%I where %I = $1)',
      fk_reference.schema_name,
      fk_reference.table_name,
      fk_reference.column_name
    ) into has_reference using p_user_id;
    if has_reference then
      raise exception 'Cannot delete this account while records in %.% still reference it.',
        fk_reference.schema_name, fk_reference.table_name
        using errcode = '23514';
    end if;
  end loop;

  return jsonb_build_object(
    'workspaceOwnerTransferred', owns_workspace,
    'jobOrdersKept', true,
    'linkedHistoryRemoved', true
  );
end;
$$;

revoke all on function public.permanently_delete_secretary_account(uuid, uuid) from public, anon, authenticated;
grant execute on function public.permanently_delete_secretary_account(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
