-- Run this after 002_normalized_tables.sql.
-- Makes the displayed Job Order number the key shown in Table Editor.

alter table public.job_orders add column if not exists job_order_number text;

with numbered_orders as (
  select owner_id, source_id, order_number,
    row_number() over (partition by owner_id, order_number order by source_id) as duplicate_position
  from public.job_orders
)
update public.job_orders as job
set job_order_number = case
  when numbered_orders.duplicate_position = 1 then numbered_orders.order_number
  else numbered_orders.order_number || '-TEMP-' || numbered_orders.duplicate_position
end
from numbered_orders
where job.owner_id = numbered_orders.owner_id and job.source_id = numbered_orders.source_id;

alter table public.job_orders alter column job_order_number set not null;
alter table public.job_orders drop constraint if exists job_orders_pkey;
alter table public.job_orders add primary key (owner_id, job_order_number);

-- Keep future saves synchronized. A temporary suffix is only used if old/demo
-- records accidentally share the same displayed Job Order number.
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
    select value, coalesce(value->>'id', value->>'number') as source_id, coalesce(value->>'number', '') as order_number,
      row_number() over (partition by coalesce(value->>'number', '') order by coalesce(value->>'id', '')) as duplicate_position
    from jsonb_array_elements(coalesce(new.data->'orders', '[]'::jsonb))
  )
  insert into public.job_orders (owner_id, source_id, job_order_number, order_number, customer_source_id, customer_name, service, description, status, priority, payment_status, total, deposit, due_date, current_department, created_on, completed_on, raw_data)
  select new.owner_id, source_id,
    case when duplicate_position = 1 then order_number else order_number || '-TEMP-' || duplicate_position end,
    order_number, nullif(value->>'customerId', ''), coalesce(value->>'customerName', ''), coalesce(value->>'service', ''), coalesce(value->>'description', ''), coalesce(value->>'status', 'New'), coalesce(value->>'priority', 'Normal'), coalesce(value->>'paymentStatus', 'Unpaid'), coalesce(nullif(value->>'total', '')::numeric, 0), coalesce(nullif(value->>'deposit', '')::numeric, 0), nullif(value->>'dueDate', '')::date, nullif(value->>'currentDepartment', ''), nullif(value->>'createdAt', '')::date, nullif(value->>'completedAt', '')::date, value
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
