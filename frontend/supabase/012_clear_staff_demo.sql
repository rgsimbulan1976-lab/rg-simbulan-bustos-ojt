-- Removes only temporary Staff demo data created by 011_seed_staff_demo.sql.
-- Keeps Staff 1, staff department assignments, Secretary data, real Job Orders,
-- database tables, and authentication accounts unchanged.

do $$
declare
  workspace_owner uuid;
begin
  select owner_id into workspace_owner
  from public.app_workspace_config
  where singleton = true;

  if workspace_owner is null then
    raise exception 'No shared workspace owner is configured.';
  end if;

  -- Proof rows are removed first. 011 does not create storage files; if you
  -- manually uploaded demo photos, remove those through Supabase Storage too.
  delete from public.proofs
  where owner_id = workspace_owner
    and order_step_id in (
      select id
      from public.order_steps
      where owner_id = workspace_owner
        and order_id like 'demo-staff-%'
    );

  delete from public.notifications
  where owner_id = workspace_owner
    and order_id like 'demo-staff-%';

  delete from public.activity_log
  where owner_id = workspace_owner
    and order_id like 'demo-staff-%';

  delete from public.order_steps
  where owner_id = workspace_owner
    and order_id like 'demo-staff-%';

  -- Remove demo orders and customers from the shared workspace JSON. The
  -- existing workspace sync trigger clears their normalized order records.
  update public.app_workspaces as workspace
  set data = jsonb_set(
    jsonb_set(
      workspace.data,
      '{orders}',
      coalesce((
        select jsonb_agg(value)
        from jsonb_array_elements(coalesce(workspace.data->'orders', '[]'::jsonb))
        where value->>'id' not like 'demo-staff-%'
      ), '[]'::jsonb)
    ),
    '{customers}',
    coalesce((
      select jsonb_agg(value)
      from jsonb_array_elements(coalesce(workspace.data->'customers', '[]'::jsonb))
      where value->>'id' not like 'demo-customer-%'
    ), '[]'::jsonb)
  ),
  updated_at = now()
  where workspace.owner_id = workspace_owner;
end;
$$;
