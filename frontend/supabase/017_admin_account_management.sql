-- Run after migration 016_auto_advance_staff_order_steps.sql in Supabase SQL Editor.
-- Provides application account status/profile data for secure account management.

create table if not exists public.app_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text not null default '',
  role text not null check (role in ('admin', 'secretary', 'staff')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.app_accounts enable row level security;

create or replace function public.is_app_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(auth.jwt()->'app_metadata'->>'role', '') = 'admin'
    or exists (
      select 1
      from auth.users
      where id = auth.uid()
        and coalesce(raw_app_meta_data->>'role', '') = 'admin'
    )
$$;

revoke all on function public.is_app_admin() from public, anon;
grant execute on function public.is_app_admin() to authenticated;

drop policy if exists "Users read own app account" on public.app_accounts;
create policy "Users read own app account" on public.app_accounts
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "Admins read app accounts" on public.app_accounts;
create policy "Admins read app accounts" on public.app_accounts
  for select to authenticated
  using (public.is_app_admin());

drop policy if exists "Admins manage app accounts" on public.app_accounts;
create policy "Admins manage app accounts" on public.app_accounts
  for all to authenticated
  using (public.is_app_admin())
  with check (public.is_app_admin());

create or replace function public.is_app_account_active(p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select is_active
    from public.app_accounts
    where user_id = p_user_id
  ), true)
$$;

revoke all on function public.is_app_account_active(uuid) from public, anon;
grant execute on function public.is_app_account_active(uuid) to authenticated;

insert into public.app_accounts (user_id, email, display_name, role, is_active)
select
  users.id,
  users.email,
  coalesce(
    nullif(users.raw_user_meta_data->>'display_name', ''),
    case when users.raw_app_meta_data->>'role' = 'admin'
      then 'Administrator'
      else split_part(users.email, '@', 1)
    end
  ),
  users.raw_app_meta_data->>'role',
  case when users.raw_app_meta_data->>'role' = 'staff'
    then coalesce(staff.is_active, true)
    else true
  end
from auth.users as users
left join public.staff_profiles as staff on staff.user_id = users.id
where coalesce(users.raw_app_meta_data->>'role', '') in ('admin', 'secretary', 'staff')
on conflict (user_id) do update
set email = excluded.email,
    display_name = excluded.display_name,
    role = excluded.role,
    updated_at = now();
