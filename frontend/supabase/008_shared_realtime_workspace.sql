-- Run after 007_customer_job_order_number.sql in Supabase SQL Editor.
-- Merge existing per-user workspaces into one shared workspace and enable Realtime.

create table if not exists public.app_workspace_config (
  singleton boolean primary key default true check (singleton),
  owner_id uuid not null references auth.users(id) on delete restrict
);

alter table public.app_workspace_config enable row level security;
revoke all on public.app_workspace_config from public, anon, authenticated;

create table if not exists public.app_workspace_merge_backups (
  owner_id uuid primary key,
  data jsonb not null,
  updated_at timestamptz not null,
  backed_up_at timestamptz not null default now()
);

alter table public.app_workspace_merge_backups enable row level security;
revoke all on public.app_workspace_merge_backups from public, anon, authenticated;

do $$
declare
  selected_owner uuid;
begin
  select owner_id into selected_owner
  from public.app_workspace_config
  where singleton = true;

  if selected_owner is null then
    select owner_id into selected_owner
    from public.app_workspaces
    order by coalesce(
      jsonb_array_length(
        case when jsonb_typeof(data->'orders') = 'array'
          then data->'orders'
          else '[]'::jsonb
        end
      ),
      0
    ) desc, updated_at desc, owner_id
    limit 1;

    if selected_owner is null then
      select id into selected_owner
      from auth.users
      order by created_at, id
      limit 1;
    end if;

    if selected_owner is null then
      raise exception 'No Supabase Auth users exist to own the shared workspace.';
    end if;

    insert into public.app_workspace_config (singleton, owner_id)
    values (true, selected_owner)
    on conflict (singleton) do nothing;
  end if;
end;
$$;

insert into public.app_workspace_merge_backups (owner_id, data, updated_at)
select owner_id, data, updated_at
from public.app_workspaces
on conflict (owner_id) do nothing;

do $$
declare
  shared_owner uuid;
  base_data jsonb;
  merged_data jsonb;
  merged_orders jsonb;
  merged_customers jsonb;
  merged_staff jsonb;
  merged_activity jsonb;
  merged_settings jsonb;
begin
  select owner_id into shared_owner
  from public.app_workspace_config
  where singleton = true;

  select data into base_data
  from public.app_workspaces
  where owner_id = shared_owner;
  base_data := coalesce(base_data, '{}'::jsonb);

  with records as (
    select
      collection.name,
      coalesce(nullif(item.value->>'id', ''), workspace.owner_id::text || ':' || md5(item.value::text)) as record_key,
      case when nullif(item.value->>'id', '') is null
        then jsonb_set(item.value, '{id}', to_jsonb('legacy-' || workspace.owner_id::text || '-' || md5(item.value::text)), true)
        else item.value
      end as record_value,
      workspace.updated_at,
      workspace.owner_id as source_owner,
      item.ordinality as position
    from public.app_workspaces as workspace
    cross join lateral (values
      ('orders', workspace.data->'orders'),
      ('customers', workspace.data->'customers'),
      ('staff', workspace.data->'staff'),
      ('activity', workspace.data->'activity')
    ) as collection(name, data)
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(collection.data) = 'array'
        then collection.data
        else '[]'::jsonb
      end
    ) with ordinality as item(value, ordinality)
  ), deduplicated as (
    select distinct on (name, record_key)
      name, record_value, updated_at, source_owner, position
    from records
    order by name, record_key, updated_at desc, source_owner, position
  )
  select
    coalesce(jsonb_agg(record_value order by updated_at desc, source_owner, position) filter (where name = 'orders'), '[]'::jsonb),
    coalesce(jsonb_agg(record_value order by updated_at desc, source_owner, position) filter (where name = 'customers'), '[]'::jsonb),
    coalesce(jsonb_agg(record_value order by updated_at desc, source_owner, position) filter (where name = 'staff'), '[]'::jsonb),
    coalesce(jsonb_agg(record_value order by updated_at desc, source_owner, position) filter (where name = 'activity'), '[]'::jsonb)
  into merged_orders, merged_customers, merged_staff, merged_activity
  from deduplicated;

  select data->'settings' into merged_settings
  from public.app_workspaces
  where data ? 'settings'
  order by updated_at desc
  limit 1;

  merged_data := base_data || jsonb_build_object(
    'orders', merged_orders,
    'customers', merged_customers,
    'staff', merged_staff,
    'activity', merged_activity,
    'settings', coalesce(merged_settings, base_data->'settings', '{}'::jsonb)
  );

  insert into public.app_workspaces (owner_id, data, updated_at)
  values (shared_owner, merged_data, now())
  on conflict (owner_id) do update
  set data = excluded.data, updated_at = excluded.updated_at;

  delete from public.app_workspaces
  where owner_id <> shared_owner;

  delete from public.customers where owner_id <> shared_owner;
  delete from public.job_orders where owner_id <> shared_owner;
  delete from public.job_order_items where owner_id <> shared_owner;
  delete from public.job_order_department_steps where owner_id <> shared_owner;
  delete from public.activity_logs where owner_id <> shared_owner;
  delete from public.workspace_settings where owner_id <> shared_owner;
end;
$$;

create or replace function public.current_app_workspace_owner_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select owner_id
  from public.app_workspace_config
  where singleton = true
$$;

revoke all on function public.current_app_workspace_owner_id() from public, anon;
grant execute on function public.current_app_workspace_owner_id() to authenticated;

create or replace function public.is_app_manager()
returns boolean
language sql
stable
as $$
  select coalesce(auth.uid() = public.current_app_workspace_owner_id(), false)
    or coalesce(auth.jwt()->'app_metadata'->>'role', '') in ('admin', 'secretary')
$$;

revoke all on function public.is_app_manager() from public, anon;
grant execute on function public.is_app_manager() to authenticated;

do $$
declare
  target_table text;
  existing_policy record;
begin
  for existing_policy in
    select policyname
    from pg_policies
    where schemaname = 'public' and tablename = 'app_workspaces'
  loop
    execute format('drop policy %I on public.app_workspaces', existing_policy.policyname);
  end loop;

  execute 'create policy "Managers read shared workspace" on public.app_workspaces for select to authenticated using (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id())';
  execute 'create policy "Managers create shared workspace" on public.app_workspaces for insert to authenticated with check (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id())';
  execute 'create policy "Managers update shared workspace" on public.app_workspaces for update to authenticated using (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id()) with check (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id())';

  foreach target_table in array array['customers', 'job_orders', 'job_order_items', 'job_order_department_steps', 'activity_logs', 'workspace_settings']
  loop
    for existing_policy in
      select policyname
      from pg_policies
      where schemaname = 'public' and tablename = target_table
    loop
      execute format('drop policy %I on public.%I', existing_policy.policyname, target_table);
    end loop;

    execute format(
      'create policy "Managers manage shared rows" on public.%I for all to authenticated using (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id()) with check (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id())',
      target_table
    );
  end loop;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'app_workspaces'
  ) then
    execute 'alter publication supabase_realtime add table public.app_workspaces';
  end if;
end;
$$;
