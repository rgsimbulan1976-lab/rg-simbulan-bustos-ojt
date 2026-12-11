-- Run after 032_staff_notification_read_access.sql.
-- Preserve staff progress notes and allow Admin replies on the same step thread.

create table if not exists public.order_step_messages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  order_step_id uuid not null references public.order_steps(id) on delete cascade,
  reply_to_message_id uuid references public.order_step_messages(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete set null,
  sender_role text not null check (sender_role in ('staff', 'admin')),
  message text not null check (length(trim(message)) between 1 and 2000),
  check (reply_to_message_id is null or sender_role = 'admin'),
  created_at timestamptz not null default now()
);

create index if not exists order_step_messages_thread_idx
  on public.order_step_messages (order_step_id, created_at);

alter table public.order_step_messages enable row level security;

drop policy if exists "Managers read order step messages" on public.order_step_messages;
create policy "Managers read order step messages" on public.order_step_messages
  for select to authenticated
  using (
    public.is_app_manager()
    and owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1
      from public.app_accounts as account
      where account.user_id = auth.uid()
        and account.role in ('admin', 'secretary')
        and account.is_active
        and account.account_status = 'active'
    )
  );

drop policy if exists "Staff read messages for their handled steps" on public.order_step_messages;
create policy "Staff read messages for their handled steps" on public.order_step_messages
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1
      from public.order_steps as step
      where step.id = order_step_messages.order_step_id
        and step.owner_id = order_step_messages.owner_id
        and (
          step.assigned_staff_id = auth.uid()
          or step.started_by = auth.uid()
          or step.completed_by = auth.uid()
        )
    )
  );

drop policy if exists "Admins reply to staff order step messages" on public.order_step_messages;
create policy "Admins reply to staff order step messages" on public.order_step_messages
  for insert to authenticated
  with check (
    public.is_app_admin()
    and owner_id = public.current_app_workspace_owner_id()
    and sender_id = auth.uid()
    and sender_role = 'admin'
    and exists (
      select 1
      from public.app_accounts as account
      where account.user_id = auth.uid()
        and account.role = 'admin'
        and account.is_active
        and account.account_status = 'active'
    )
    and exists (
      select 1
      from public.order_steps as step
      where step.id = order_step_messages.order_step_id
        and step.owner_id = order_step_messages.owner_id
      and exists (
        select 1
        from public.order_step_messages as staff_note
        where staff_note.id = order_step_messages.reply_to_message_id
          and staff_note.order_step_id = step.id
          and staff_note.sender_role = 'staff'
      )
    )
  );

grant select, insert on public.order_step_messages to authenticated;

-- Existing progress notes were stored on the step; migrate them into the
-- conversation so replies remain attached without discarding the source note.
insert into public.order_step_messages (
  owner_id, order_step_id, sender_id, sender_role, message, created_at
)
select
  step.owner_id,
  step.id,
  coalesce(step.completed_by, step.assigned_staff_id, step.started_by),
  'staff',
  step.note,
  coalesce(step.completed_at, step.updated_at, step.created_at, now())
from public.order_steps as step
where trim(step.note) <> ''
  and coalesce(step.completed_by, step.assigned_staff_id, step.started_by) is not null
  and not exists (
    select 1
    from public.order_step_messages as existing
    where existing.order_step_id = step.id
      and existing.sender_role = 'staff'
      and existing.sender_id = coalesce(step.completed_by, step.assigned_staff_id, step.started_by)
      and existing.message = step.note
      and existing.created_at = coalesce(step.completed_at, step.updated_at, step.created_at, now())
  );

create or replace function public.record_staff_order_step_note()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
    and new.completed_by = auth.uid()
    and new.status = 'Completed'
    and new.completed_at is distinct from old.completed_at
    and trim(new.note) <> ''
    and exists (
      select 1
      from public.staff_profiles as profile
      where profile.user_id = auth.uid()
        and profile.is_active
    )
  then
    insert into public.order_step_messages (
      owner_id, order_step_id, sender_id, sender_role, message, created_at
    ) values (
      new.owner_id, new.id, auth.uid(), 'staff', new.note, new.completed_at
    );
  end if;
  return new;
end;
$$;

revoke all on function public.record_staff_order_step_note() from public, anon, authenticated;

drop trigger if exists record_staff_order_step_note on public.order_steps;
create trigger record_staff_order_step_note
  after update of completed_at on public.order_steps
  for each row execute function public.record_staff_order_step_note();

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'order_step_messages'
  ) then
    alter publication supabase_realtime add table public.order_step_messages;
  end if;
end;
$$;

notify pgrst, 'reload schema';
