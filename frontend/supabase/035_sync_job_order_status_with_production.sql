-- Job Order status reflects the completion state of its full production route.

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
  if exists (
    select 1
    from public.order_steps as step
    where step.owner_id = new.owner_id
      and step.order_id = new.order_id
      and step.status <> 'Completed'
  ) then
    next_order_status := 'In Progress';

    select department.name into next_department_name
    from public.order_steps as step
    left join public.departments as department on department.id = step.department_id
    where step.owner_id = new.owner_id
      and step.order_id = new.order_id
      and step.status <> 'Completed'
    order by step.sequence, department.sort_order nulls last, step.id
    limit 1;
  else
    next_order_status := 'Completed';
  end if;

  update public.app_workspaces as workspace
  set data = jsonb_set(
    workspace.data,
    '{orders}',
    coalesce((
      select jsonb_agg(
        case
          when order_entry.value->>'id' = new.order_id::text
            and coalesce(order_entry.value->>'isDraft', 'false') <> 'true'
            and coalesce(order_entry.value->>'status', '') not in ('Draft', 'Cancelled')
          then
            case
              when next_order_status = 'In Progress' and next_department_name is not null
              then jsonb_set(
                jsonb_set(order_entry.value, '{status}', to_jsonb(next_order_status), true),
                '{currentDepartment}', to_jsonb(next_department_name), true
              )
              else jsonb_set(order_entry.value, '{status}', to_jsonb(next_order_status), true)
            end
          else order_entry.value
        end
        order by order_entry.ordinality
      )
      from jsonb_array_elements(coalesce(workspace.data->'orders', '[]'::jsonb))
        with ordinality as order_entry(value, ordinality)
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

with route_state as (
  select
    step.owner_id,
    step.order_id,
    bool_and(step.status = 'Completed') as route_complete,
    (
      select department.name
      from public.order_steps as remaining_step
      left join public.departments as department on department.id = remaining_step.department_id
      where remaining_step.owner_id = step.owner_id
        and remaining_step.order_id = step.order_id
        and remaining_step.status <> 'Completed'
      order by remaining_step.sequence, department.sort_order nulls last, remaining_step.id
      limit 1
    ) as current_department
  from public.order_steps as step
  group by step.owner_id, step.order_id
)
update public.app_workspaces as workspace
set data = jsonb_set(
  workspace.data,
  '{orders}',
  coalesce((
    select jsonb_agg(
      case
        when route_state.order_id is not null
          and coalesce(order_entry.value->>'isDraft', 'false') <> 'true'
          and coalesce(order_entry.value->>'status', '') not in ('Draft', 'Cancelled')
        then
          case
            when not route_state.route_complete and route_state.current_department is not null
            then jsonb_set(
              jsonb_set(order_entry.value, '{status}', to_jsonb('In Progress'::text), true),
              '{currentDepartment}', to_jsonb(route_state.current_department), true
            )
            when route_state.route_complete
            then jsonb_set(order_entry.value, '{status}', to_jsonb('Completed'::text), true)
            else jsonb_set(order_entry.value, '{status}', to_jsonb('In Progress'::text), true)
          end
        else order_entry.value
      end
      order by order_entry.ordinality
    )
    from jsonb_array_elements(coalesce(workspace.data->'orders', '[]'::jsonb))
      with ordinality as order_entry(value, ordinality)
    left join route_state
      on route_state.owner_id = workspace.owner_id
      and route_state.order_id::text = order_entry.value->>'id'
  ), '[]'::jsonb),
  true
),
updated_at = now()
where exists (
  select 1 from route_state
  where route_state.owner_id = workspace.owner_id
);

notify pgrst, 'reload schema';
