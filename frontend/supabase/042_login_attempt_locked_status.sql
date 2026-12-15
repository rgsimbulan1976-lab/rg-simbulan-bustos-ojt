-- Migration 042: Add 'locked' account_status for 5-attempt hard-lock
-- Keeps 'inactive' for 3-attempt soft-lock and adds 'locked' for 5-attempt hard-lock.
-- The account-login Edge Function already handles all logic; this only extends the constraint.

alter table public.app_accounts
  drop constraint if exists app_accounts_account_status_check;

alter table public.app_accounts
  add constraint app_accounts_account_status_check
  check (account_status in ('active', 'inactive', 'locked', 'resigned'));

-- Back-fill any existing accounts that reached 5+ attempts to 'locked'
update public.app_accounts
set account_status = 'locked'
where account_status = 'inactive'
  and failed_login_attempts >= 5;
