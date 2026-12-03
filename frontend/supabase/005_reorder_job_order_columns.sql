-- Run this after 004_remove_job_order_source_id.sql.
-- PostgreSQL cannot move a column in place, so this safely rebuilds job_orders.

create table public.job_orders_new (
  owner_id uuid not null references auth.users(id) on delete cascade,
  job_order_number text not null,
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
  primary key (owner_id, job_order_number)
);

insert into public.job_orders_new (owner_id, job_order_number, customer_source_id, customer_name, service, description, status, priority, payment_status, total, deposit, due_date, current_department, created_on, completed_on, raw_data)
select owner_id, job_order_number, customer_source_id, customer_name, service, description, status, priority, payment_status, total, deposit, due_date, current_department, created_on, completed_on, raw_data
from public.job_orders;

drop table public.job_orders;
alter table public.job_orders_new rename to job_orders;
alter table public.job_orders enable row level security;
create policy "Users manage their own rows" on public.job_orders
  for all to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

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

update public.app_workspaces set data = data;
