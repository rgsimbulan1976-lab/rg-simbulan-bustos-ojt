-- One-time manual data reset. Do not include this in a routine deployment.
-- Clears Job Orders and their production records/history while preserving
-- accounts, staff, departments, settings, and data.customers. Normalized
-- customer snapshots derived from each Job Order are cleared with those orders.
-- Proof metadata is removed; physical files in Supabase Storage are not.

begin;

do $$
declare
  required_table text;
begin
  foreach required_table in array array[
    'public.app_workspaces',
    'public.order_steps',
    'public.job_orders',
    'public.job_order_items',
    'public.job_order_department_steps',
    'public.activity_logs',
    'public.activity_log',
    'public.proofs',
    'public.notifications'
  ]
  loop
    if to_regclass(required_table) is null then
      raise exception 'Required table % is missing; apply the application schema migrations before running this reset.', required_table;
    end if;
  end loop;
end
$$;

-- Clear the canonical workspace copy so a later save cannot recreate old jobs.
-- Other workspace data, including the separate customers list and settings,
-- remains untouched.
update public.app_workspaces
set data = jsonb_set(
      jsonb_set(coalesce(data, '{}'::jsonb), '{orders}', '[]'::jsonb, true),
      '{activity}', '[]'::jsonb, true
    ),
    updated_at = now();

-- Remove Job Order data from retained migration backups without deleting
-- unrelated workspace data from those backups.
do $$
begin
  if to_regclass('public.app_workspace_merge_backups') is not null then
    execute $statement$
      update public.app_workspace_merge_backups
      set data = jsonb_set(
            jsonb_set(coalesce(data, '{}'::jsonb), '{orders}', '[]'::jsonb, true),
            '{activity}', '[]'::jsonb, true
          )
    $statement$;
  end if;
end
$$;

-- These append-only histories cannot be row-deleted; truncate only the
-- Job Order-specific assignment history tables.
do $$
begin
  if to_regclass('public.order_step_assignment_history') is not null
     and to_regclass('public.staff_assignment_history') is not null then
    execute 'truncate table public.order_step_assignment_history, public.staff_assignment_history';
  elsif to_regclass('public.order_step_assignment_history') is not null then
    execute 'truncate table public.order_step_assignment_history';
  elsif to_regclass('public.staff_assignment_history') is not null then
    execute 'truncate table public.staff_assignment_history';
  end if;
  if to_regclass('public.secretary_job_order_assignment_history') is not null then
    execute 'truncate table public.secretary_job_order_assignment_history';
  end if;
  if to_regclass('public.overdue_alert_history') is not null then
    execute 'delete from public.overdue_alert_history';
  end if;
end
$$;

delete from public.activity_log;
delete from public.notifications
where order_id is not null or order_step_id is not null;
delete from public.proofs;
delete from public.order_steps;
delete from public.job_order_items;
delete from public.job_order_department_steps;
delete from public.job_orders;
delete from public.activity_logs;

commit;
