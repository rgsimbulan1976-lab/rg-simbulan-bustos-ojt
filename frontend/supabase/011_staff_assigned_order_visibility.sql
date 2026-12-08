-- Run after 010_staff_workflow_actions.sql.
-- Staff can see locked future steps in their assigned departments so the
-- Job Orders list can show the full department route without exposing other work.

drop policy if exists "Staff read their department steps" on public.order_steps;
create policy "Staff read their department steps" on public.order_steps
  for select to authenticated
  using (
    owner_id = public.current_app_workspace_owner_id()
    and (assigned_staff_id is null or assigned_staff_id = auth.uid())
    and exists (
      select 1
      from public.staff_profiles as profile
      join public.staff_departments as assignment
        on assignment.staff_id = profile.user_id
      where profile.user_id = auth.uid()
        and profile.is_active
        and assignment.department_id = order_steps.department_id
    )
  );
