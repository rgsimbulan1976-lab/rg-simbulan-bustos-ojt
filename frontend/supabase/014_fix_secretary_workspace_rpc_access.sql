-- Reconcile the Secretary's trusted database role and use one authorization
-- check for both shared-workspace RPCs.

do $$
declare
  secretary_user_id uuid;
begin
  select id into secretary_user_id
  from auth.users
  where lower(email) = 'rgsimbulan1976@gmail.com';

  if secretary_user_id is null then
    raise exception 'Secretary account rgsimbulan1976@gmail.com was not found in Supabase Auth. Check Authentication > Users and update this migration to the correct email.';
  end if;

  update auth.users
  set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
    || jsonb_build_object('role', 'secretary')
  where id = secretary_user_id;
end;
$$;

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
        and (
          lower(email) = 'rgsimbulan1976@gmail.com'
          or coalesce(raw_app_meta_data->>'role', '') in ('admin', 'secretary')
        )
    )
$$;

revoke all on function public.is_app_manager() from public, anon;
grant execute on function public.is_app_manager() to authenticated;

create or replace function public.get_shared_workspace()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  workspace_owner uuid;
  workspace_data jsonb;
begin
  if auth.uid() is null or not public.is_app_manager() then
    raise exception 'You are not authorized to access the shared workspace.'
      using errcode = '42501';
  end if;

  workspace_owner := public.current_app_workspace_owner_id();
  if workspace_owner is null then
    raise exception 'The shared workspace owner is not configured.';
  end if;

  select data into workspace_data
  from public.app_workspaces
  where owner_id = workspace_owner;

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
begin
  if auth.uid() is null or not public.is_app_manager() then
    raise exception 'You are not authorized to save the shared workspace.'
      using errcode = '42501';
  end if;

  workspace_owner := public.current_app_workspace_owner_id();
  if workspace_owner is null then
    raise exception 'The shared workspace owner is not configured.';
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
