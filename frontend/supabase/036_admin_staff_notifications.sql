-- Run after 035_sync_job_order_status_with_production.sql.
-- Mirror Staff-workflow notifications into active Admin inboxes.

create or replace function public.notify_admins_of_staff_notifications()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if new.message like 'Announcement from %'
    or exists (
      select 1
      from public.app_accounts as recipient
      where recipient.user_id = new.user_id
        and recipient.role = 'admin'
    ) then
    return new;
  end if;

  insert into public.notifications (
    owner_id, user_id, message, order_id, order_step_id, created_at
  )
  select new.owner_id, recipient.user_id, new.message, new.order_id, new.order_step_id, new.created_at
  from public.app_accounts as recipient
  where recipient.role = 'admin'
    and recipient.is_active
    and recipient.account_status = 'active'
    and recipient.user_id <> new.user_id;

  return new;
end;
$$;

drop trigger if exists notifications_mirror_to_admins on public.notifications;
create trigger notifications_mirror_to_admins
after insert on public.notifications
for each row execute function public.notify_admins_of_staff_notifications();

revoke all on function public.notify_admins_of_staff_notifications() from public, anon, authenticated;

notify pgrst, 'reload schema';
