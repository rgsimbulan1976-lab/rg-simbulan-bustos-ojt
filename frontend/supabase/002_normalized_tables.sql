-- Run this AFTER schema.sql in Supabase Dashboard > SQL Editor.
-- It creates readable operational tables from the workspace data already saved by the app.

create table if not exists public.customers (
  owner_id uuid not null references auth.users(id) on delete cascade,
  source_id text not null,
  name text not null default '',
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  raw_data jsonb not null default '{}'::jsonb,
  primary key (owner_id, source_id)
);

create table if not exists public.job_orders (
  owner_id uuid not null references auth.users(id) on delete cascade,
  source_id text not null,
  order_number text not null default '',
  customer_source_id text,
  customer_name text not null default '',
  service text not null default '',
  description text not null default '',
  status text not null default 'New',
  priority text not null default 'Normal',
  payment_status text not null default 'Unpaid',
  total numeric not null default 0,
  deposit numeric not null default 0,
  due_date date,
  current_department text,
  created_on date,
  completed_on date,
  raw_data jsonb not null default '{}'::jsonb,
  primary key (owner_id, source_id)
);

-- Demo and legacy records can temporarily reuse a displayed JO number.
-- The stable source_id remains the unique database identifier.
alter table public.job_orders drop constraint if exists job_orders_owner_id_order_number_key;

create table if not exists public.job_order_items (
  owner_id uuid not null references auth.users(id) on delete cascade,
  order_source_id text not null,
  item_index integer not null,
  quantity numeric not null default 0,
  unit text not null default '',
  item text not null default '',
  primary key (owner_id, order_source_id, item_index)
);

create table if not exists public.job_order_department_steps (
  owner_id uuid not null references auth.users(id) on delete cascade,
  order_source_id text not null,
  department text not null,
  step_position integer not null,
  step_status text not null default 'Upcoming',
  proof_urls jsonb not null default '[]'::jsonb,
  primary key (owner_id, order_source_id, department)
);

create table if not exists public.activity_logs (
  owner_id uuid not null references auth.users(id) on delete cascade,
  source_id text not null,
  message text not null default '',
  activity_date date,
  raw_data jsonb not null default '{}'::jsonb,
  primary key (owner_id, source_id)
);

create table if not exists public.workspace_settings (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.customers enable row level security;
alter table public.job_orders enable row level security;
alter table public.job_order_items enable row level security;
alter table public.job_order_department_steps enable row level security;
alter table public.activity_logs enable row level security;
alter table public.workspace_settings enable row level security;

do $$
declare
  table_name text;
begin
  foreach table_name in array array['customers', 'job_orders', 'job_order_items', 'job_order_department_steps', 'activity_logs', 'workspace_settings']
  loop
    execute format('drop policy if exists "Users manage their own rows" on public.%I', table_name);
    execute format('create policy "Users manage their own rows" on public.%I for all to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)', table_name);
  end loop;
end $$;

create or replace function public.sync_workspace_tables()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.job_order_department_steps where owner_id = new.owner_id;
  delete from public.job_order_items where owner_id = new.owner_id;
  delete from public.job_orders where owner_id = new.owner_id;
  delete from public.customers where owner_id = new.owner_id;
  delete from public.activity_logs where owner_id = new.owner_id;

  insert into public.customers (owner_id, source_id, name, phone, email, address, raw_data)
  select new.owner_id, coalesce(value->>'id', value->>'email', md5(value::text)), coalesce(value->>'name', ''), coalesce(value->>'phone', ''), coalesce(value->>'email', ''), coalesce(value->>'address', ''), value
  from jsonb_array_elements(coalesce(new.data->'customers', '[]'::jsonb));

  insert into public.job_orders (owner_id, source_id, order_number, customer_source_id, customer_name, service, description, status, priority, payment_status, total, deposit, due_date, current_department, created_on, completed_on, raw_data)
  select new.owner_id, coalesce(value->>'id', value->>'number'), coalesce(value->>'number', ''), nullif(value->>'customerId', ''), coalesce(value->>'customerName', ''), coalesce(value->>'service', ''), coalesce(value->>'description', ''), coalesce(value->>'status', 'New'), coalesce(value->>'priority', 'Normal'), coalesce(value->>'paymentStatus', 'Unpaid'), coalesce(nullif(value->>'total', '')::numeric, 0), coalesce(nullif(value->>'deposit', '')::numeric, 0), nullif(value->>'dueDate', '')::date, nullif(value->>'currentDepartment', ''), nullif(value->>'createdAt', '')::date, nullif(value->>'completedAt', '')::date, value
  from jsonb_array_elements(coalesce(new.data->'orders', '[]'::jsonb));

  insert into public.job_order_items (owner_id, order_source_id, item_index, quantity, unit, item)
  select new.owner_id, coalesce(order_data.value->>'id', order_data.value->>'number'), item_data.ordinality::integer, coalesce(nullif(item_data.value->>'quantity', '')::numeric, 0), coalesce(item_data.value->>'unit', ''), coalesce(item_data.value->>'item', '')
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

drop trigger if exists sync_workspace_tables_after_save on public.app_workspaces;
create trigger sync_workspace_tables_after_save
after insert or update of data on public.app_workspaces
for each row execute function public.sync_workspace_tables();

-- Populate the new tables from existing cloud workspaces immediately.
update public.app_workspaces set data = data;
