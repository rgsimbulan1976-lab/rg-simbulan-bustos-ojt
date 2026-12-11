-- Migration 038: Persist dismissal of bell notifications (bell dropdown only)
-- Run after 037 in Supabase SQL Editor
-- This stores dismissals keyed by `${order.id}:${alert}` or `notification:${id}`

create table if not exists public.notification_dismissals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  dismissal_key text not null,
  dismissed_at timestamptz not null default now(),
  unique (user_id, dismissal_key)
);

create index if not exists notification_dismissals_user_idx
  on public.notification_dismissals (user_id, dismissed_at desc);

alter table public.notification_dismissals
  enable row level security;

drop policy if exists "Users manage own notification dismissals"
  on public.notification_dismissals;

create policy "Users manage own notification dismissals"
  on public.notification_dismissals for all to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and user_id = auth.uid()
  )
  with check (
    owner_id = public.current_app_workspace_owner_id()
    and user_id = auth.uid()
  );

revoke all on public.notification_dismissals from public, anon;
grant select, insert, delete on public.notification_dismissals to authenticated;

notify pgrst, 'reload schema';
