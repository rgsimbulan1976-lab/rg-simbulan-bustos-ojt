-- Run after 008_shared_realtime_workspace.sql.
-- Adds staff accounts, department assignments, and the production workflow schema.
-- Existing Job Orders remain in app_workspaces; order_steps refer to their stable JSON id.

create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  sort_order integer not null unique,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.departments (name, sort_order)
values
  ('Lamination', 1),
  ('CNC', 2),
  ('Milling', 3),
  ('Assembly', 4),
  ('Finishing', 5),
  ('Upholstery', 6),
  ('Metalwork', 7),
  ('Glasswork', 8),
  ('Stonework', 9)
on conflict (name) do update
set sort_order = excluded.sort_order, is_active = true;

create table if not exists public.staff_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.staff_departments (
  staff_id uuid not null references public.staff_profiles(user_id) on delete cascade,
  department_id uuid not null references public.departments(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (staff_id, department_id)
);

create table if not exists public.step_templates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  product_type text not null,
  department_id uuid not null references public.departments(id) on delete restrict,
  sequence integer not null check (sequence > 0),
  is_parallel boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (owner_id, product_type, sequence, department_id)
);

create table if not exists public.order_steps (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  order_id text not null,
  order_number text not null default '',
  department_id uuid not null references public.departments(id) on delete restrict,
  sequence integer not null check (sequence > 0),
  status text not null default 'Locked'
    check (status in ('Locked', 'Pending', 'In Progress', 'Completed', 'Needs Redo')),
  assigned_staff_id uuid references public.staff_profiles(user_id) on delete set null,
  started_at timestamptz,
  started_by uuid references auth.users(id) on delete set null,
  completed_at timestamptz,
  completed_by uuid references auth.users(id) on delete set null,
  note text not null default '',
  reject_reason text not null default '',
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  is_parallel boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, order_id, sequence, department_id)
);

create table if not exists public.proofs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  order_step_id uuid not null references public.order_steps(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  file_path text not null unique,
  note text not null default '',
  uploaded_at timestamptz not null default now()
);

create table if not exists public.activity_log (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  user_id uuid references auth.users(id) on delete set null,
  order_id text not null,
  order_step_id uuid references public.order_steps(id) on delete set null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete cascade,
  message text not null,
  order_id text,
  order_step_id uuid references public.order_steps(id) on delete cascade,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists staff_departments_department_idx
  on public.staff_departments (department_id, staff_id);
create index if not exists step_templates_product_sequence_idx
  on public.step_templates (owner_id, product_type, sequence);
create index if not exists order_steps_order_idx
  on public.order_steps (owner_id, order_id, sequence);
create index if not exists order_steps_staff_queue_idx
  on public.order_steps (assigned_staff_id, status, sequence);
create index if not exists order_steps_department_queue_idx
  on public.order_steps (department_id, status, sequence);
create index if not exists proofs_step_uploaded_idx
  on public.proofs (order_step_id, uploaded_at);
create index if not exists activity_log_owner_created_idx
  on public.activity_log (owner_id, created_at desc);
create index if not exists notifications_user_read_created_idx
  on public.notifications (user_id, is_read, created_at desc);

update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', 'staff')
where lower(email) in ('staff1@gmail.com', 'staff2@gmail.com', 'staff3@gmail.com');

create or replace function public.set_temp_staff_role()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if lower(coalesce(new.email, '')) in ('staff1@gmail.com', 'staff2@gmail.com', 'staff3@gmail.com') then
    new.raw_app_meta_data := coalesce(new.raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', 'staff');
  end if;
  return new;
end;
$$;

create or replace function public.seed_temp_staff_profile()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  staff_name text;
  department_names text[];
begin
  case lower(coalesce(new.email, ''))
    when 'staff1@gmail.com' then
      staff_name := 'Staff 1';
      department_names := array['Lamination', 'CNC', 'Milling'];
    when 'staff2@gmail.com' then
      staff_name := 'Staff 2';
      department_names := array['Assembly', 'Finishing', 'Upholstery'];
    when 'staff3@gmail.com' then
      staff_name := 'Staff 3';
      department_names := array['Metalwork', 'Glasswork', 'Stonework'];
    else
      return new;
  end case;

  with inserted_profile as (
    insert into public.staff_profiles (user_id, email, display_name)
    values (new.id, lower(new.email), staff_name)
    on conflict (user_id) do nothing
    returning user_id
  )
  insert into public.staff_departments (staff_id, department_id)
  select inserted_profile.user_id, department.id
  from inserted_profile
  cross join unnest(department_names) as assigned_department(name)
  join public.departments as department on department.name = assigned_department.name
  on conflict (staff_id, department_id) do nothing;

  return new;
end;
$$;

drop trigger if exists set_temp_staff_role_before_insert on auth.users;
create trigger set_temp_staff_role_before_insert
before insert on auth.users
for each row execute function public.set_temp_staff_role();

drop trigger if exists set_temp_staff_role_before_email_update on auth.users;
create trigger set_temp_staff_role_before_email_update
before update of email on auth.users
for each row execute function public.set_temp_staff_role();

drop trigger if exists seed_temp_staff_profile_after_insert on auth.users;
create trigger seed_temp_staff_profile_after_insert
after insert on auth.users
for each row execute function public.seed_temp_staff_profile();

with staff_accounts as (
  select id, lower(email) as email,
    case lower(email)
      when 'staff1@gmail.com' then 'Staff 1'
      when 'staff2@gmail.com' then 'Staff 2'
      when 'staff3@gmail.com' then 'Staff 3'
    end as display_name
  from auth.users
  where lower(email) in ('staff1@gmail.com', 'staff2@gmail.com', 'staff3@gmail.com')
), inserted_profiles as (
  insert into public.staff_profiles (user_id, email, display_name)
  select id, email, display_name
  from staff_accounts
  on conflict (user_id) do nothing
  returning user_id, email
)
insert into public.staff_departments (staff_id, department_id)
select inserted_profiles.user_id, department.id
from inserted_profiles
join staff_accounts on staff_accounts.id = inserted_profiles.user_id
cross join lateral unnest(
  case staff_accounts.email
    when 'staff1@gmail.com' then array['Lamination', 'CNC', 'Milling']
    when 'staff2@gmail.com' then array['Assembly', 'Finishing', 'Upholstery']
    else array['Metalwork', 'Glasswork', 'Stonework']
  end
) as assigned_department(name)
join public.departments as department on department.name = assigned_department.name
on conflict (staff_id, department_id) do nothing;

alter table public.departments enable row level security;
alter table public.staff_profiles enable row level security;
alter table public.staff_departments enable row level security;
alter table public.step_templates enable row level security;
alter table public.order_steps enable row level security;
alter table public.proofs enable row level security;
alter table public.activity_log enable row level security;
alter table public.notifications enable row level security;

drop policy if exists "Authenticated users read departments" on public.departments;
create policy "Authenticated users read departments" on public.departments
  for select to authenticated using (true);
drop policy if exists "Managers manage departments" on public.departments;
create policy "Managers manage departments" on public.departments
  for all to authenticated
  using (public.is_app_manager())
  with check (public.is_app_manager());

drop policy if exists "Staff and managers read staff profiles" on public.staff_profiles;
create policy "Staff and managers read staff profiles" on public.staff_profiles
  for select to authenticated
  using (user_id = auth.uid() or public.is_app_manager());
drop policy if exists "Managers manage staff profiles" on public.staff_profiles;
create policy "Managers manage staff profiles" on public.staff_profiles
  for all to authenticated
  using (public.is_app_manager())
  with check (public.is_app_manager());

drop policy if exists "Staff and managers read staff departments" on public.staff_departments;
create policy "Staff and managers read staff departments" on public.staff_departments
  for select to authenticated
  using (staff_id = auth.uid() or public.is_app_manager());
drop policy if exists "Managers manage staff departments" on public.staff_departments;
create policy "Managers manage staff departments" on public.staff_departments
  for all to authenticated
  using (public.is_app_manager())
  with check (public.is_app_manager());

drop policy if exists "Managers read step templates" on public.step_templates;
create policy "Managers read step templates" on public.step_templates
  for select to authenticated
  using (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id());
drop policy if exists "Managers manage step templates" on public.step_templates;
create policy "Managers manage step templates" on public.step_templates
  for all to authenticated
  using (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id())
  with check (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id());

drop policy if exists "Managers manage order steps" on public.order_steps;
create policy "Managers manage order steps" on public.order_steps
  for all to authenticated
  using (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id())
  with check (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id());
drop policy if exists "Staff read their department steps" on public.order_steps;
create policy "Staff read their department steps" on public.order_steps
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1 from public.staff_departments as assignment
      where assignment.staff_id = auth.uid()
        and assignment.department_id = order_steps.department_id
    )
    and status <> 'Locked'
  );

drop policy if exists "Managers manage proofs" on public.proofs;
create policy "Managers manage proofs" on public.proofs
  for all to authenticated
  using (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id())
  with check (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id());
drop policy if exists "Staff read proofs for their departments" on public.proofs;
create policy "Staff read proofs for their departments" on public.proofs
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1
      from public.order_steps as step
      join public.staff_departments as assignment
        on assignment.department_id = step.department_id
       and assignment.staff_id = auth.uid()
      where step.id = proofs.order_step_id
        and step.owner_id = proofs.owner_id
    )
  );
drop policy if exists "Staff upload proofs for their active steps" on public.proofs;
create policy "Staff upload proofs for their active steps" on public.proofs
  for insert to authenticated
  with check (
    owner_id = public.current_app_workspace_owner_id()
    and uploaded_by = auth.uid()
    and exists (
      select 1
      from public.order_steps as step
      join public.staff_departments as assignment
        on assignment.department_id = step.department_id
       and assignment.staff_id = auth.uid()
      where step.id = proofs.order_step_id
        and step.owner_id = proofs.owner_id
        and step.status in ('In Progress', 'Needs Redo')
        and (step.assigned_staff_id is null or step.assigned_staff_id = auth.uid())
    )
  );

drop policy if exists "Managers read activity log" on public.activity_log;
create policy "Managers read activity log" on public.activity_log
  for select to authenticated
  using (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id());
drop policy if exists "Staff read activity for their departments" on public.activity_log;
create policy "Staff read activity for their departments" on public.activity_log
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and (
      user_id = auth.uid()
      or exists (
        select 1
        from public.order_steps as step
        join public.staff_departments as assignment
          on assignment.department_id = step.department_id
         and assignment.staff_id = auth.uid()
        where step.id = activity_log.order_step_id
          and step.owner_id = activity_log.owner_id
      )
    )
  );
drop policy if exists "Managers write activity log" on public.activity_log;
create policy "Managers write activity log" on public.activity_log
  for insert to authenticated
  with check (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id());

drop policy if exists "Users read their notifications" on public.notifications;
create policy "Users read their notifications" on public.notifications
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and (user_id = auth.uid() or public.is_app_manager())
  );
drop policy if exists "Managers create notifications" on public.notifications;
create policy "Managers create notifications" on public.notifications
  for insert to authenticated
  with check (public.is_app_manager() and owner_id = public.current_app_workspace_owner_id());

drop policy if exists "Staff read assigned job orders" on public.job_orders;
create policy "Staff read assigned job orders" on public.job_orders
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1
      from public.order_steps as step
      join public.staff_departments as assignment
        on assignment.department_id = step.department_id
       and assignment.staff_id = auth.uid()
      where step.owner_id = job_orders.owner_id
        and step.order_id = job_orders.raw_data->>'id'
    )
  );

drop policy if exists "Staff read items for assigned job orders" on public.job_order_items;
create policy "Staff read items for assigned job orders" on public.job_order_items
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1
      from public.job_orders as job
      join public.order_steps as step
        on step.owner_id = job.owner_id
       and step.order_id = job.raw_data->>'id'
      join public.staff_departments as assignment
        on assignment.department_id = step.department_id
       and assignment.staff_id = auth.uid()
      where job.owner_id = job_order_items.owner_id
        and coalesce(job.raw_data->>'id', job.raw_data->>'number') = job_order_items.order_source_id
    )
  );

drop policy if exists "Staff read customers for assigned job orders" on public.customers;
create policy "Staff read customers for assigned job orders" on public.customers
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and exists (
      select 1
      from public.job_orders as job
      join public.order_steps as step
        on step.owner_id = job.owner_id
       and step.order_id = job.raw_data->>'id'
      join public.staff_departments as assignment
        on assignment.department_id = step.department_id
       and assignment.staff_id = auth.uid()
      where job.owner_id = customers.owner_id
        and job.job_order_number = customers.job_order_number
    )
  );

create or replace function public.can_access_staff_proof(object_name text, for_upload boolean default false)
returns boolean
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  path_parts text[];
  step_id uuid;
  step_row public.order_steps%rowtype;
begin
  path_parts := storage.foldername(object_name);
  if path_parts is null
    or array_length(path_parts, 1) < 4
    or path_parts[1] <> public.current_app_workspace_owner_id()::text
  then
    return false;
  end if;

  begin
    step_id := path_parts[3]::uuid;
  exception when invalid_text_representation then
    return false;
  end;

  select * into step_row
  from public.order_steps
  where id = step_id and owner_id = public.current_app_workspace_owner_id();
  if not found then return false; end if;

  if for_upload then
    return path_parts[4] = auth.uid()::text
      and step_row.status in ('In Progress', 'Needs Redo')
      and (step_row.assigned_staff_id is null or step_row.assigned_staff_id = auth.uid())
      and exists (
        select 1 from public.staff_departments
        where staff_id = auth.uid() and department_id = step_row.department_id
      );
  end if;

  return public.is_app_manager()
    or step_row.assigned_staff_id = auth.uid()
    or exists (
      select 1 from public.staff_departments
      where staff_id = auth.uid() and department_id = step_row.department_id
    );
end;
$$;

revoke all on function public.can_access_staff_proof(text, boolean) from public, anon;
grant execute on function public.can_access_staff_proof(text, boolean) to authenticated;

insert into storage.buckets (id, name, public)
values ('staff-proofs', 'staff-proofs', false)
on conflict (id) do update set public = false;

drop policy if exists "Staff upload proof files for active steps" on storage.objects;
create policy "Staff upload proof files for active steps" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'staff-proofs' and public.can_access_staff_proof(name, true));

drop policy if exists "Staff and managers read proof files" on storage.objects;
create policy "Staff and managers read proof files" on storage.objects
  for select to authenticated
  using (bucket_id = 'staff-proofs' and public.can_access_staff_proof(name, false));

drop policy if exists "Managers delete proof files" on storage.objects;
create policy "Managers delete proof files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'staff-proofs' and public.is_app_manager() and public.can_access_staff_proof(name, false));

create or replace function public.save_staff_departments(p_staff_id uuid, p_department_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_app_manager() then
    raise exception 'Only an Admin or Secretary can change staff assignments.'
      using errcode = 'insufficient_privilege';
  end if;

  if not exists (
    select 1 from public.staff_profiles
    where user_id = p_staff_id and is_active
  ) then
    raise exception 'The selected staff account is missing or inactive.'
      using errcode = 'foreign_key_violation';
  end if;

  if exists (
    select 1
    from unnest(coalesce(p_department_ids, '{}'::uuid[])) as requested(department_id)
    left join public.departments as department on department.id = requested.department_id
    where department.id is null or not department.is_active
  ) then
    raise exception 'One or more selected departments are unavailable.'
      using errcode = 'foreign_key_violation';
  end if;

  delete from public.staff_departments where staff_id = p_staff_id;

  insert into public.staff_departments (staff_id, department_id)
  select p_staff_id, requested.department_id
  from (
    select distinct department_id
    from unnest(coalesce(p_department_ids, '{}'::uuid[])) as selected(department_id)
  ) as requested;
end;
$$;

revoke all on function public.save_staff_departments(uuid, uuid[]) from public, anon;
grant execute on function public.save_staff_departments(uuid, uuid[]) to authenticated;

do $$
declare
  realtime_table text;
begin
  foreach realtime_table in array array[
    'departments', 'staff_profiles', 'staff_departments', 'job_orders',
    'job_order_items', 'customers', 'order_steps', 'proofs', 'activity_log', 'notifications'
  ]
  loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = realtime_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', realtime_table);
    end if;
  end loop;
end;
$$;
