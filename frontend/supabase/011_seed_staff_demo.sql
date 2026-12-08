-- Temporary visual demo data for the Staff workspace.
-- Run after 008_shared_realtime_workspace.sql and 009_staff_workflow.sql.
-- It uses only demo-staff-* records and can be removed without touching real orders.

do $$
declare
  workspace_owner uuid;
  staff_one uuid;
  demo_orders jsonb;
  demo_customers jsonb;
begin
  select owner_id into workspace_owner
  from public.app_workspace_config
  where singleton = true;

  if workspace_owner is null then
    raise exception 'No shared workspace owner is configured. Run 008_shared_realtime_workspace.sql first.';
  end if;

  select user_id into staff_one
  from public.staff_profiles
  where lower(email) = 'staff1@gmail.com' and is_active
  limit 1;

  if staff_one is null then
    raise exception 'staff1@gmail.com is not an active staff profile. Create or activate Staff 1 first.';
  end if;

  demo_orders := jsonb_build_array(
    jsonb_build_object(
      'id', 'demo-staff-jo-1001', 'number', 'DEMO-JO-1001', 'customerId', 'demo-customer-1',
      'customerName', 'Simbulan Residence', 'customerPhone', '09175550101', 'customerEmail', 'simbulan.residence@example.com', 'customerAddress', 'Quezon City',
      'service', 'Reception counter', 'description', 'Custom reception counter for the main lobby.',
      'lineItems', jsonb_build_array(jsonb_build_object('quantity', 1, 'unit', 'SET', 'item', 'Reception counter', 'unitPrice', 48500)),
      'status', 'In Progress', 'priority', 'Urgent', 'paymentStatus', 'Partial', 'total', 48500, 'deposit', 20000,
      'dueDate', to_char(current_date, 'YYYY-MM-DD'), 'dueTime', '16:00', 'createdAt', to_char(current_date - 3, 'YYYY-MM-DD'),
      'assignedDepartments', jsonb_build_array('Lamination', 'CNC'), 'currentDepartment', 'Lamination'
    ),
    jsonb_build_object(
      'id', 'demo-staff-jo-1002', 'number', 'DEMO-JO-1002', 'customerId', 'demo-customer-2',
      'customerName', 'Northstar Hotel', 'customerPhone', '09175550102', 'customerEmail', 'purchasing@northstar.example.com', 'customerAddress', 'Makati City',
      'service', 'Feature wall panels', 'description', 'Milling revision for feature wall panels.',
      'lineItems', jsonb_build_array(jsonb_build_object('quantity', 12, 'unit', 'PCS', 'item', 'Feature wall panel', 'unitPrice', 3200)),
      'status', 'In Progress', 'priority', 'Normal', 'paymentStatus', 'Partial', 'total', 38400, 'deposit', 10000,
      'dueDate', to_char(current_date + 1, 'YYYY-MM-DD'), 'dueTime', '13:00', 'createdAt', to_char(current_date - 5, 'YYYY-MM-DD'),
      'assignedDepartments', jsonb_build_array('Milling', 'Finishing'), 'currentDepartment', 'Milling'
    ),
    jsonb_build_object(
      'id', 'demo-staff-jo-1003', 'number', 'DEMO-JO-1003', 'customerId', 'demo-customer-3',
      'customerName', 'Luna Cafe', 'customerPhone', '09175550103', 'customerEmail', 'orders@lunacafe.example.com', 'customerAddress', 'Marikina City',
      'service', 'Display cabinet', 'description', 'CNC cutting for cafe display cabinet components.',
      'lineItems', jsonb_build_array(jsonb_build_object('quantity', 2, 'unit', 'SETS', 'item', 'Display cabinet', 'unitPrice', 22500)),
      'status', 'Confirmed', 'priority', 'Normal', 'paymentStatus', 'Unpaid', 'total', 45000, 'deposit', 0,
      'dueDate', to_char(current_date + 3, 'YYYY-MM-DD'), 'dueTime', '10:00', 'createdAt', to_char(current_date - 1, 'YYYY-MM-DD'),
      'assignedDepartments', jsonb_build_array('CNC', 'Assembly'), 'currentDepartment', 'CNC'
    ),
    jsonb_build_object(
      'id', 'demo-staff-jo-1004', 'number', 'DEMO-JO-1004', 'customerId', 'demo-customer-4',
      'customerName', 'Cedar & Co.', 'customerPhone', '09175550104', 'customerEmail', 'hello@cedar.example.com', 'customerAddress', 'Taguig City',
      'service', 'Wall-mounted shelves', 'description', 'Completed lamination work for wall-mounted shelves.',
      'lineItems', jsonb_build_array(jsonb_build_object('quantity', 6, 'unit', 'PCS', 'item', 'Wall-mounted shelf', 'unitPrice', 4600)),
      'status', 'Completed', 'priority', 'Low', 'paymentStatus', 'Paid', 'total', 27600, 'deposit', 27600,
      'dueDate', to_char(current_date, 'YYYY-MM-DD'), 'dueTime', '11:00', 'createdAt', to_char(current_date - 7, 'YYYY-MM-DD'), 'completedAt', to_char(current_date, 'YYYY-MM-DD'),
      'assignedDepartments', jsonb_build_array('Lamination'), 'currentDepartment', 'Lamination', 'completedDepartments', jsonb_build_array('Lamination')
    )
  );

  demo_customers := jsonb_build_array(
    jsonb_build_object('id', 'demo-customer-1', 'name', 'Simbulan Residence', 'phone', '09175550101', 'email', 'simbulan.residence@example.com', 'address', 'Quezon City'),
    jsonb_build_object('id', 'demo-customer-2', 'name', 'Northstar Hotel', 'phone', '09175550102', 'email', 'purchasing@northstar.example.com', 'address', 'Makati City'),
    jsonb_build_object('id', 'demo-customer-3', 'name', 'Luna Cafe', 'phone', '09175550103', 'email', 'orders@lunacafe.example.com', 'address', 'Marikina City'),
    jsonb_build_object('id', 'demo-customer-4', 'name', 'Cedar & Co.', 'phone', '09175550104', 'email', 'hello@cedar.example.com', 'address', 'Taguig City')
  );

  update public.app_workspaces as workspace
  set data = jsonb_set(
    jsonb_set(
      workspace.data,
      '{orders}',
      coalesce((select jsonb_agg(value) from jsonb_array_elements(coalesce(workspace.data->'orders', '[]'::jsonb)) where value->>'id' not like 'demo-staff-%'), '[]'::jsonb) || demo_orders
    ),
    '{customers}',
    coalesce((select jsonb_agg(value) from jsonb_array_elements(coalesce(workspace.data->'customers', '[]'::jsonb)) where value->>'id' not like 'demo-customer-%'), '[]'::jsonb) || demo_customers
  ),
  updated_at = now()
  where workspace.owner_id = workspace_owner;

  delete from public.order_steps
  where owner_id = workspace_owner and order_id like 'demo-staff-%';

  insert into public.order_steps (owner_id, order_id, order_number, department_id, sequence, status, assigned_staff_id, started_at, note, reject_reason)
  select workspace_owner, 'demo-staff-jo-1001', 'DEMO-JO-1001', id, 1, 'In Progress', staff_one, now() - interval '2 hours', 'Lamination is in progress.', '' from public.departments where name = 'Lamination'
  union all
  select workspace_owner, 'demo-staff-jo-1001', 'DEMO-JO-1001', id, 2, 'Pending', staff_one, null, '', '' from public.departments where name = 'CNC'
  union all
  select workspace_owner, 'demo-staff-jo-1002', 'DEMO-JO-1002', id, 1, 'Needs Redo', staff_one, null, 'Please review the revised panel dimensions.', 'Panel finish needs correction before approval.' from public.departments where name = 'Milling'
  union all
  select workspace_owner, 'demo-staff-jo-1003', 'DEMO-JO-1003', id, 1, 'Pending', staff_one, null, '', '' from public.departments where name = 'CNC'
  union all
  select workspace_owner, 'demo-staff-jo-1004', 'DEMO-JO-1004', id, 1, 'Completed', staff_one, now() - interval '4 hours', 'Lamination completed and checked.', '' from public.departments where name = 'Lamination';

  delete from public.activity_log
  where owner_id = workspace_owner and order_id like 'demo-staff-%';

  insert into public.activity_log (owner_id, user_id, order_id, order_step_id, action, details, created_at)
  select workspace_owner, staff_one, step.order_id, step.id, 'step_started', jsonb_build_object('department', department.name, 'order_number', step.order_number), now() - interval '2 hours'
  from public.order_steps as step join public.departments as department on department.id = step.department_id
  where step.owner_id = workspace_owner and step.order_id = 'demo-staff-jo-1001'
  union all
  select workspace_owner, staff_one, step.order_id, step.id, 'redo_requested', jsonb_build_object('department', department.name, 'order_number', step.order_number), now() - interval '1 hour'
  from public.order_steps as step join public.departments as department on department.id = step.department_id
  where step.owner_id = workspace_owner and step.order_id = 'demo-staff-jo-1002'
  union all
  select workspace_owner, staff_one, step.order_id, step.id, 'step_completed', jsonb_build_object('department', department.name, 'order_number', step.order_number), now() - interval '30 minutes'
  from public.order_steps as step join public.departments as department on department.id = step.department_id
  where step.owner_id = workspace_owner and step.order_id = 'demo-staff-jo-1004';
end;
$$;
