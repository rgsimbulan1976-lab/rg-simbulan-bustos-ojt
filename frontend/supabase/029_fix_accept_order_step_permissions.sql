-- Restores authenticated staff access to the existing secure acceptance RPC.
-- No Job Order data or workflow rules are changed by this migration.

grant usage on schema public to authenticated;
grant execute on function public.accept_order_step(uuid) to authenticated;

notify pgrst, 'reload schema';
