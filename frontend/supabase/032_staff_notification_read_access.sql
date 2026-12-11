-- Run after 031_permanently_delete_secretary_account.sql.
-- Allow staff to mark only their own notifications as read.
drop policy if exists "Users mark their own notifications read" on public.notifications;
create policy "Users mark their own notifications read" on public.notifications
  for update to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and user_id = auth.uid()
  )
  with check (
    owner_id = public.current_app_workspace_owner_id()
    and user_id = auth.uid()
  );

revoke update on public.notifications from public, anon, authenticated;
grant update (is_read) on public.notifications to authenticated;

create or replace function public.publish_staff_announcement(p_message text)
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  workspace_owner uuid := public.current_app_workspace_owner_id();
  sender_role text := coalesce(auth.jwt()->'app_metadata'->>'role', '');
  recipient_count integer;
begin
  if not public.is_app_manager() then
    raise exception 'Only an Admin or Secretary can send staff announcements.';
  end if;

  if length(btrim(coalesce(p_message, ''))) not between 1 and 2000 then
    raise exception 'Announcement must contain between 1 and 2000 characters.';
  end if;

  insert into public.notifications (owner_id, user_id, message)
  select workspace_owner,
         profile.user_id,
         'Announcement from ' ||
           case when sender_role = 'admin' then 'Admin' else 'Secretary' end ||
           ': ' || btrim(p_message)
  from public.staff_profiles as profile
  where profile.is_active;

  get diagnostics recipient_count = row_count;
  return recipient_count;
end;
$$;

revoke all on function public.publish_staff_announcement(text) from public, anon;
grant execute on function public.publish_staff_announcement(text) to authenticated;

create or replace function public.notify_staff_of_order_step_assignment()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  department_name text;
begin
  if new.assigned_staff_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.assigned_staff_id is not distinct from new.assigned_staff_id then
      return new;
    end if;
  end if;

  select name into department_name
  from public.departments
  where id = new.department_id;

  insert into public.notifications (owner_id, user_id, message, order_id, order_step_id)
  values (
    new.owner_id,
    new.assigned_staff_id,
    format(
      'New Job Order assignment: %s · %s.',
      coalesce(nullif(new.order_number, ''), new.order_id),
      coalesce(department_name, 'Production')
    ),
    new.order_id,
    new.id
  );
  return new;
end;
$$;

drop trigger if exists staff_notification_after_order_step_insert on public.order_steps;
create trigger staff_notification_after_order_step_insert
after insert on public.order_steps
for each row execute function public.notify_staff_of_order_step_assignment();

drop trigger if exists staff_notification_after_order_step_reassignment on public.order_steps;
create trigger staff_notification_after_order_step_reassignment
after update of assigned_staff_id on public.order_steps
for each row execute function public.notify_staff_of_order_step_assignment();

create or replace function public.notify_staff_of_order_activity()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  assigned_staff uuid;
  department_name text;
  step_created_at timestamptz;
  activity_message text;
begin
  if new.order_step_id is null then
    return new;
  end if;

  select step.assigned_staff_id, department.name, step.created_at
  into assigned_staff, department_name, step_created_at
  from public.order_steps as step
  left join public.departments as department on department.id = step.department_id
  where step.id = new.order_step_id
    and step.owner_id = new.owner_id;
  if assigned_staff is null then
    return new;
  end if;
  if new.action = 'step_became_pending' and step_created_at = new.created_at then
    return new;
  end if;

  activity_message := case new.action
    when 'step_became_pending' then 'Job Order step is ready'
    when 'step_approved' then 'Job Order approved'
    when 'step_rejected' then 'Job Order sent back for redo'
    when 'step_completed' then 'Job Order progress submitted for review'
    when 'step_submitted_for_review' then 'Job Order update submitted for review'
    when 'step_started' then 'Job Order work started'
    when 'step_paused' then 'Job Order work paused'
    when 'step_resumed' then 'Job Order work resumed'
    else 'Job Order status changed'
  end;

  insert into public.notifications (owner_id, user_id, message, order_id, order_step_id)
  values (
    new.owner_id,
    assigned_staff,
    format(
      '%s: %s · %s.',
      activity_message,
      coalesce(nullif(new.details->>'order_number', ''), new.order_id),
      coalesce(new.details->>'department', department_name, 'Production')
    ),
    new.order_id,
    new.order_step_id
  );
  return new;
end;
$$;

drop trigger if exists staff_notification_after_order_activity on public.activity_log;
create trigger staff_notification_after_order_activity
after insert on public.activity_log
for each row execute function public.notify_staff_of_order_activity();

revoke all on function public.notify_staff_of_order_step_assignment() from public, anon, authenticated;
revoke all on function public.notify_staff_of_order_activity() from public, anon, authenticated;

notify pgrst, 'reload schema';
