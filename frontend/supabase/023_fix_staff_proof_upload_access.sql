-- Run after 022_staff_handover_and_account_status.sql.
-- Keeps staff proof files private while matching the client path:
-- workspace-owner / order-id / step-id / staff-id / file-name

create or replace function public.can_upload_staff_proof(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, storage
as $$
declare
  path_parts text[];
  step_id uuid;
begin
  path_parts := storage.foldername(object_name);
  if array_length(path_parts, 1) <> 4
    or path_parts[4] <> auth.uid()::text
  then
    return false;
  end if;

  begin
    step_id := path_parts[3]::uuid;
  exception when invalid_text_representation then
    return false;
  end;

  return exists (
    select 1
    from public.order_steps as step
    join public.staff_profiles as profile
      on profile.user_id = auth.uid() and profile.is_active
    join public.staff_departments as assignment
      on assignment.staff_id = auth.uid()
     and assignment.department_id = step.department_id
    where step.id = step_id
      and step.owner_id::text = path_parts[1]
      and step.owner_id = public.current_app_workspace_owner_id()
      and step.status = 'In Progress'
      and step.assigned_staff_id = auth.uid()
  );
end;
$$;

revoke all on function public.can_upload_staff_proof(text) from public, anon;
grant execute on function public.can_upload_staff_proof(text) to authenticated;

drop policy if exists "Staff upload proof files for active steps" on storage.objects;
create policy "Staff upload proof files for active steps" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'staff-proofs'
    and public.can_upload_staff_proof(name)
  );

notify pgrst, 'reload schema';
