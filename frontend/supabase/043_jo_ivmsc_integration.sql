-- Migration 043: JO ↔ IVMSC Integration
-- Creates the jo_ivmsc_status table that stores GIBO/BOM/material readiness
-- pushed back from IVMSC. The Secretary dashboard reads this table.
-- Run after 042_login_attempt_locked_status.sql.

-- ============================================================================
-- TABLE: jo_ivmsc_status
-- One row per JO number. Written by the receive-ivmsc-update Edge Function
-- using the service role. Read by authenticated secretaries/admins.
-- ============================================================================
create table if not exists public.jo_ivmsc_status (
  jo_number              text primary key,
  rgs_jo_id              text,
  gibo_status            text not null default 'pending'
                           check (gibo_status in (
                             'pending',
                             'bom_in_progress',
                             'ready_for_secretary',
                             'sent_to_secretary'
                           )),
  bom_status             text,
  bom_id                 text,
  production_file_count       integer not null default 0,
  production_categories_complete integer not null default 0,
  -- Serialised per-department material readiness from IVMSC
  -- Shape: [{ department: string, ready: boolean, missing: number }]
  department_readiness   jsonb not null default '[]'::jsonb,
  -- Summary material counts for the Secretary overview
  material_total         integer not null default 0,
  material_ready         integer not null default 0,
  sent_to_secretary_at   timestamptz,
  last_synced_at         timestamptz not null default now()
);

alter table public.jo_ivmsc_status enable row level security;

-- Managers (secretary + admin role in app_metadata) read their own JO statuses
drop policy if exists "Managers read ivmsc status" on public.jo_ivmsc_status;
create policy "Managers read ivmsc status" on public.jo_ivmsc_status
  for select to authenticated
  using (public.is_app_manager());

-- Only the service_role (Edge Functions) may write
drop policy if exists "Service role write ivmsc status" on public.jo_ivmsc_status;
create policy "Service role write ivmsc status" on public.jo_ivmsc_status
  for all to service_role
  using (true)
  with check (true);

-- Add to Realtime so the Secretary dashboard receives live push updates
-- when IVMSC sends back a status change.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'jo_ivmsc_status'
  ) then
    alter publication supabase_realtime add table public.jo_ivmsc_status;
  end if;
end;
$$;

-- ============================================================================
-- FUNCTION: get_jo_ivmsc_status(text[])
-- Called by the Secretary dashboard to bulk-fetch statuses for visible JOs.
-- Returns only JOs that exist in the table (others are implicitly 'pending').
-- ============================================================================
create or replace function public.get_jo_ivmsc_status(p_jo_numbers text[])
returns table (
  jo_number                      text,
  rgs_jo_id                      text,
  gibo_status                    text,
  bom_status                     text,
  bom_id                         text,
  production_file_count          integer,
  production_categories_complete integer,
  department_readiness           jsonb,
  material_total                 integer,
  material_ready                 integer,
  sent_to_secretary_at           timestamptz,
  last_synced_at                 timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    jo_number,
    rgs_jo_id,
    gibo_status,
    bom_status,
    bom_id,
    production_file_count,
    production_categories_complete,
    department_readiness,
    material_total,
    material_ready,
    sent_to_secretary_at,
    last_synced_at
  from public.jo_ivmsc_status
  where jo_number = any(p_jo_numbers)
    and public.is_app_manager();
$$;

revoke all on function public.get_jo_ivmsc_status(text[]) from public, anon;
grant execute on function public.get_jo_ivmsc_status(text[]) to authenticated;

notify pgrst, 'reload schema';
