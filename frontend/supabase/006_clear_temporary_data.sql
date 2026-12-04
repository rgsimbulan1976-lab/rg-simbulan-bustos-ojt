-- Destructive full reset of application data for every user.
-- Keeps Supabase Authentication users, database structure, and Storage files.
-- Run only when you intend to permanently clear every workspace.
delete from public.job_order_department_steps;
delete from public.job_order_items;
delete from public.job_orders;
delete from public.activity_logs;
delete from public.customers;
delete from public.workspace_settings;
delete from public.app_workspaces;
