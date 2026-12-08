-- Restores Secretary access to the shared workspace.
-- The login UI defaults an account without app_metadata to “secretary”, but
-- Supabase RLS correctly uses the signed JWT app_metadata instead.

update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
  || jsonb_build_object('role', 'secretary')
where lower(email) in ('rgsimbulan1976@gmail.com');

create or replace function public.is_app_manager()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(auth.uid() = public.current_app_workspace_owner_id(), false)
    or coalesce(auth.jwt()->'app_metadata'->>'role', '') in ('admin', 'secretary')
    or auth.uid() = '39f2cb14-b2cd-4f4d-b625-cb3cf5cf9a16'::uuid
    or exists (
      select 1
      from auth.users
      where id = auth.uid()
        and lower(email) in ('rgsimbulan1976@gmail.com')
    )
$$;

revoke all on function public.is_app_manager() from public, anon;
grant execute on function public.is_app_manager() to authenticated;

drop policy if exists "Managers read shared workspace" on public.app_workspaces;
create policy "Managers read shared workspace" on public.app_workspaces
  for select to authenticated
  using (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id());

drop policy if exists "Managers create shared workspace" on public.app_workspaces;
create policy "Managers create shared workspace" on public.app_workspaces
  for insert to authenticated
  with check (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id());

drop policy if exists "Managers update shared workspace" on public.app_workspaces;
create policy "Managers update shared workspace" on public.app_workspaces
  for update to authenticated
  using (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id())
  with check (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id());

-- Use a controlled RPC for the shared workspace. This avoids PostgREST upsert
-- policy edge cases while still allowing only the configured owner, an admin,
-- or the real Secretary account to read and save the shared data.
create or replace function public.get_shared_workspace()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  workspace_owner uuid;
  caller_email text;
  workspace_data jsonb;
begin
  select owner_id into workspace_owner from public.app_workspace_config where singleton = true;
  select lower(email) into caller_email from auth.users where id = auth.uid();

  if auth.uid() is null or (
    auth.uid() <> workspace_owner
    and auth.uid() <> '39f2cb14-b2cd-4f4d-b625-cb3cf5cf9a16'::uuid
    and caller_email <> 'rgsimbulan1976@gmail.com'
    and coalesce(auth.jwt()->'app_metadata'->>'role', '') not in ('admin', 'secretary')
  ) then
    raise exception 'You are not authorized to access the shared workspace.' using errcode = '42501';
  end if;

  select data into workspace_data from public.app_workspaces where owner_id = workspace_owner;
  return workspace_data;
end;
$$;

create or replace function public.save_shared_workspace(p_workspace jsonb)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  workspace_owner uuid;
  caller_email text;
begin
  select owner_id into workspace_owner from public.app_workspace_config where singleton = true;
  select lower(email) into caller_email from auth.users where id = auth.uid();

  if auth.uid() is null or (
    auth.uid() <> workspace_owner
    and auth.uid() <> '39f2cb14-b2cd-4f4d-b625-cb3cf5cf9a16'::uuid
    and caller_email <> 'rgsimbulan1976@gmail.com'
    and coalesce(auth.jwt()->'app_metadata'->>'role', '') not in ('admin', 'secretary')
  ) then
    raise exception 'You are not authorized to save the shared workspace.' using errcode = '42501';
  end if;

  insert into public.app_workspaces (owner_id, data, updated_at)
  values (workspace_owner, coalesce(p_workspace, '{}'::jsonb), now())
  on conflict (owner_id) do update
  set data = excluded.data, updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.get_shared_workspace() from public, anon;
revoke all on function public.save_shared_workspace(jsonb) from public, anon;
grant execute on function public.get_shared_workspace() to authenticated;
grant execute on function public.save_shared_workspace(jsonb) to authenticated;
