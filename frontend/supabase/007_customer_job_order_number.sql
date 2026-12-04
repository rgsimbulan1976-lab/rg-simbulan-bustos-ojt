-- Replaces public.customers.source_id with the Job Order number requested for
-- the customer table. Run after 005 in Supabase Dashboard > SQL Editor.
-- Safe to rerun if a previous attempt failed.
-- Each row now represents the customer details captured for one Job Order.

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'customers' and column_name = 'source_id'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'customers' and column_name = 'job_order_number'
  ) then
    alter table public.customers rename column source_id to job_order_number;
  end if;
end $$;

alter table public.customers drop constraint if exists customers_pkey;
alter table public.customers add primary key (owner_id, job_order_number);

alter table public.job_orders
  add column if not exists customer_source_id text,
  add column if not exists customer_name text not null default '',
  add column if not exists service text not null default '',
  add column if not exists description text not null default '',
  add column if not exists status text not null default 'New',
  add column if not exists priority text not null default 'Normal',
  add column if not exists payment_status text not null default 'Unpaid',
  add column if not exists total numeric not null default 0,
  add column if not exists deposit numeric not null default 0,
  add column if not exists due_date date,
  add column if not exists current_department text,
  add column if not exists created_on date,
  add column if not exists completed_on date,
  add column if not exists raw_data jsonb not null default '{}'::jsonb;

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

  with customer_orders as (
    select value, coalesce(value->>'number', '') as job_order_number,
      row_number() over (partition by coalesce(value->>'number', '') order by coalesce(value->>'id', '')) as duplicate_position
    from jsonb_array_elements(coalesce(new.data->'orders', '[]'::jsonb))
  )
  insert into public.customers (owner_id, job_order_number, name, phone, email, address, raw_data)
  select new.owner_id,
    case when duplicate_position = 1 then job_order_number else job_order_number || '-TEMP-' || duplicate_position end,
    coalesce(value->>'customerName', ''),
    coalesce(value->>'customerPhone', ''),
    coalesce(value->>'customerEmail', ''),
    coalesce(value->>'customerAddress', ''),
    jsonb_build_object('customer_id', coalesce(value->>'customerId', ''), 'job_order_number', job_order_number)
  from customer_orders
  where nullif(job_order_number, '') is not null
    and nullif(value->>'customerName', '') is not null;

  with order_rows as (
    select value, coalesce(value->>'number', '') as job_order_number,
      row_number() over (partition by coalesce(value->>'number', '') order by coalesce(value->>'id', '')) as duplicate_position
    from jsonb_array_elements(coalesce(new.data->'orders', '[]'::jsonb))
  )
  insert into public.job_orders (owner_id, job_order_number, customer_source_id, customer_name, service, description, status, priority, payment_status, total, deposit, due_date, current_department, created_on, completed_on, raw_data)
  select new.owner_id,
    case when duplicate_position = 1 then job_order_number else job_order_number || '-TEMP-' || duplicate_position end,
    nullif(value->>'customerId', ''), coalesce(value->>'customerName', ''), coalesce(value->>'service', ''), coalesce(value->>'description', ''), coalesce(value->>'status', 'New'), coalesce(value->>'priority', 'Normal'), coalesce(value->>'paymentStatus', 'Unpaid'), coalesce(nullif(value->>'total', '')::numeric, 0), coalesce(nullif(value->>'deposit', '')::numeric, 0), nullif(value->>'dueDate', '')::date, nullif(value->>'currentDepartment', ''), nullif(value->>'createdAt', '')::date, nullif(value->>'completedAt', '')::date, value
  from order_rows;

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

-- Populate the renamed column from the saved Job Orders immediately.
update public.app_workspaces set data = data;
