-- Share the existing workspace document between Admin and Secretary accounts.
-- The account with existing workspace data is preferred; Secretary wins ties.
create table if not exists public.app_workspace_registry (
  workspace_key text primary key check (workspace_key = 'main'),
  owner_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

alter table public.app_workspace_registry enable row level security;
revoke all on public.app_workspace_registry from public, anon, authenticated;

do $$
declare
  selected_owner uuid;
begin
  select u.id
    into selected_owner
    from auth.users u
    left join public.app_workspaces w on w.owner_id = u.id
   where u.raw_app_meta_data ->> 'role' in ('admin', 'secretary')
   order by (w.owner_id is not null) desc,
            case u.raw_app_meta_data ->> 'role' when 'secretary' then 0 else 1 end,
            u.created_at
   limit 1;

  if selected_owner is null then
    raise exception 'Create an Admin or Secretary account with App Metadata role before applying this migration.';
  end if;

  insert into public.app_workspace_registry (workspace_key, owner_id)
  values ('main', selected_owner)
  on conflict (workspace_key) do nothing;
end
$$;

create or replace function public.get_shared_workspace()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  current_role text := auth.jwt() -> 'app_metadata' ->> 'role';
  workspace_data jsonb;
begin
  if current_role not in ('admin', 'secretary') then
    raise exception 'Only Admin and Secretary accounts can access the shared workspace.'
      using errcode = '42501';
  end if;

  select w.data
    into workspace_data
    from public.app_workspace_registry r
    left join public.app_workspaces w on w.owner_id = r.owner_id
   where r.workspace_key = 'main';

  return workspace_data;
end;
$$;

create or replace function public.save_shared_workspace(p_data jsonb)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_role text := auth.jwt() -> 'app_metadata' ->> 'role';
  workspace_owner uuid;
begin
  if current_role not in ('admin', 'secretary') then
    raise exception 'Only Admin and Secretary accounts can update the shared workspace.'
      using errcode = '42501';
  end if;

  if jsonb_typeof(p_data) <> 'object' then
    raise exception 'Workspace data must be a JSON object.'
      using errcode = '22023';
  end if;

  select owner_id
    into workspace_owner
    from public.app_workspace_registry
   where workspace_key = 'main';

  if workspace_owner is null then
    raise exception 'The shared workspace owner is not configured. Re-run migration 021 after creating account roles.';
  end if;

  insert into public.app_workspaces (owner_id, data, updated_at)
  values (workspace_owner, p_data, now())
  on conflict (owner_id) do update
    set data = excluded.data,
        updated_at = excluded.updated_at;

  return true;
end;
$$;

revoke all on function public.get_shared_workspace() from public, anon;
revoke all on function public.save_shared_workspace(jsonb) from public, anon;
grant execute on function public.get_shared_workspace() to authenticated;
grant execute on function public.save_shared_workspace(jsonb) to authenticated;
