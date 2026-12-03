-- Run this once in Supabase Dashboard > SQL Editor.
-- The app stores the current workspace document per signed-in user.
-- This preserves the existing React data model while making it cloud-backed.
create table if not exists public.app_workspaces (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.app_workspaces enable row level security;

create policy "Users read their own workspace" on public.app_workspaces
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy "Users create their own workspace" on public.app_workspaces
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy "Users update their own workspace" on public.app_workspaces
  for update to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

insert into storage.buckets (id, name, public)
values ('department-proofs', 'department-proofs', true)
on conflict (id) do nothing;

create policy "Users upload their own proof images" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'department-proofs' and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
create policy "Proof images are readable" on storage.objects
  for select to authenticated using (bucket_id = 'department-proofs');
create policy "Users delete their own proof images" on storage.objects
  for delete to authenticated using (
    bucket_id = 'department-proofs' and (storage.foldername(name))[1] = (select auth.uid()::text)
  );
