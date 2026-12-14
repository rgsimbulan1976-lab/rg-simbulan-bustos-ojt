-- Migration 039: Allow secretaries to read order step assignment history
-- Previously only admins could read this table. Secretaries also need
-- read access so the Assignment History section in the edit/view modal works.

drop policy if exists "Secretaries read order step assignment history" on public.order_step_assignment_history;

create policy "Secretaries read order step assignment history"
  on public.order_step_assignment_history
  for select to authenticated
  using (
    exists (
      select 1 from public.app_accounts as account
      where account.user_id = auth.uid()
        and account.role = 'secretary'
        and account.is_active
        and account.account_status = 'active'
    )
  );
