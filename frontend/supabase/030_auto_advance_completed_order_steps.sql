-- A completed production step releases the next department in the route.
-- The next step remains unassigned, so an eligible staff member must accept it.

create or replace function public.release_next_order_step_after_completion()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  next_sequence integer;
begin
  if new.status <> 'Completed' or old.status = 'Completed' then
    return new;
  end if;

  if exists (
    select 1
    from public.order_steps as peer_step
    where peer_step.owner_id = new.owner_id
      and peer_step.order_id = new.order_id
      and peer_step.sequence = new.sequence
      and peer_step.status <> 'Completed'
  ) then
    return new;
  end if;

  select min(step.sequence)
    into next_sequence
  from public.order_steps as step
  where step.owner_id = new.owner_id
    and step.order_id = new.order_id
    and step.sequence > new.sequence
    and step.status <> 'Completed';

  if next_sequence is not null then
    update public.order_steps
    set status = 'Pending',
        updated_at = now()
    where owner_id = new.owner_id
      and order_id = new.order_id
      and sequence = next_sequence
      and status = 'Locked';
  end if;

  return new;
end;
$$;

drop trigger if exists release_next_order_step_after_completion on public.order_steps;
create trigger release_next_order_step_after_completion
after update of status on public.order_steps
for each row execute function public.release_next_order_step_after_completion();

-- When a locked route step becomes pending, reflect that department and status
-- in the Admin and Secretary Job Order lists.
create or replace function public.sync_workspace_job_order_status_from_step()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  next_order_status text;
  next_department_name text;
begin
  if old.status = 'Locked' and new.status = 'Pending' then
    next_order_status := 'Pending';
    select name into next_department_name
    from public.departments
    where id = new.department_id;
  elsif new.status = 'In Progress' then
    next_order_status := 'In Progress';
    select name into next_department_name
    from public.departments
    where id = new.department_id;
  elsif old.assigned_staff_id is null and new.assigned_staff_id is not null
    and new.status = 'Pending' then
    next_order_status := 'Confirmed';
    select name into next_department_name
    from public.departments
    where id = new.department_id;
  elsif new.status = 'Completed' and not exists (
    select 1
    from public.order_steps as step
    where step.owner_id = new.owner_id
      and step.order_id = new.order_id
      and step.status <> 'Completed'
  ) then
    next_order_status := 'Completed';
  else
    return new;
  end if;

  update public.app_workspaces as workspace
  set data = jsonb_set(
    workspace.data,
    '{orders}',
    coalesce((
      select jsonb_agg(
        case when order_data.value->>'id' = new.order_id then
          case when next_department_name is not null then
            jsonb_set(
              jsonb_set(order_data.value, '{status}', to_jsonb(next_order_status), true),
              '{currentDepartment}', to_jsonb(next_department_name), true
            )
          else jsonb_set(order_data.value, '{status}', to_jsonb(next_order_status), true)
          end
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

-- Repair routes that were completed while the approval gate was holding the
-- following department in Locked status.
with open_route_frontier as (
  select owner_id, order_id, min(sequence) as sequence
  from public.order_steps
  where status <> 'Completed'
  group by owner_id, order_id
)
update public.order_steps as step
set status = 'Pending',
    updated_at = now()
from open_route_frontier as frontier
where step.owner_id = frontier.owner_id
  and step.order_id = frontier.order_id
  and step.sequence = frontier.sequence
  and step.status = 'Locked'
  and not exists (
    select 1
    from public.order_steps as previous_step
    where previous_step.owner_id = step.owner_id
      and previous_step.order_id = step.order_id
      and previous_step.sequence < step.sequence
      and previous_step.status <> 'Completed'
  );

notify pgrst, 'reload schema';
