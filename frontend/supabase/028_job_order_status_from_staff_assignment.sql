-- Keep the top-level Job Order status aligned with the staff acceptance flow.
-- Pending: no staff member has accepted the current production step.
-- Confirmed: a staff member accepted the step.
-- In Progress: a staff member started work.

create or replace function public.sync_workspace_job_order_status_from_step()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  next_order_status text;
begin
  if new.status = 'In Progress' then
    next_order_status := 'In Progress';
  elsif old.assigned_staff_id is null and new.assigned_staff_id is not null
    and new.status = 'Pending' then
    next_order_status := 'Confirmed';
  else
    return new;
  end if;

  update public.app_workspaces as workspace
  set data = jsonb_set(
    workspace.data,
    '{orders}',
    coalesce((
      select jsonb_agg(
        case when order_data.value->>'id' = new.order_id
          then jsonb_set(order_data.value, '{status}', to_jsonb(next_order_status), true)
          else order_data.value
        end
      )
      from jsonb_array_elements(coalesce(workspace.data->'orders', '[]'::jsonb)) as order_data(value)
    ), '[]'::jsonb),
    true
  ),
  updated_at = now()
  where workspace.owner_id = new.owner_id;

  return new;
end;
$$;

drop trigger if exists sync_workspace_job_order_status_after_staff_action on public.order_steps;
create trigger sync_workspace_job_order_status_after_staff_action
after update of assigned_staff_id, status on public.order_steps
for each row execute function public.sync_workspace_job_order_status_from_step();

-- Correct existing orders that are still unclaimed but were previously shown
-- as New or Confirmed in the Admin and Secretary lists.
update public.app_workspaces as workspace
set data = jsonb_set(
  workspace.data,
  '{orders}',
  coalesce((
    select jsonb_agg(
      case
        when order_data.value->>'status' in ('New', 'Confirmed')
          and exists (
            select 1
            from public.order_steps as step
            where step.owner_id = workspace.owner_id
              and step.order_id = order_data.value->>'id'
              and step.status = 'Pending'
              and step.assigned_staff_id is null
          )
        then jsonb_set(order_data.value, '{status}', '"Pending"'::jsonb, true)
        else order_data.value
      end
    )
    from jsonb_array_elements(coalesce(workspace.data->'orders', '[]'::jsonb)) as order_data(value)
  ), '[]'::jsonb),
  true
)
where exists (
  select 1
  from jsonb_array_elements(coalesce(workspace.data->'orders', '[]'::jsonb)) as order_data(value)
  join public.order_steps as step
    on step.owner_id = workspace.owner_id
   and step.order_id = order_data.value->>'id'
  where order_data.value->>'status' in ('New', 'Confirmed')
    and step.status = 'Pending'
    and step.assigned_staff_id is null
);

notify pgrst, 'reload schema';
