-- Migration 041: Fix get_staff_step_details RPC
-- The original function used INNER JOIN on the customers table which causes
-- a 400 Bad Request whenever a job order has no matching customers row.
-- Changed to LEFT JOIN so the RPC works even when customer data is missing.

CREATE OR REPLACE FUNCTION public.get_staff_step_details(p_user_id uuid)
RETURNS TABLE (
  step_id uuid,
  order_id text,
  order_number text,
  department_id uuid,
  department_name text,
  sequence integer,
  status text,
  started_at timestamptz,
  completed_at timestamptz,
  note text,
  reject_reason text,
  is_parallel boolean,
  created_at timestamptz,
  updated_at timestamptz,
  customer_name text,
  customer_phone text,
  customer_email text,
  job_order_number text,
  product_type text,
  total_amount numeric,
  has_proof boolean,
  proof_count integer,
  proof_uploaded_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
BEGIN
  SELECT owner_id INTO v_owner_id
  FROM public.app_workspace_registry
  WHERE workspace_key = 'main';

  IF v_owner_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    os.id AS step_id,
    os.order_id,
    os.order_number,
    os.department_id,
    d.name AS department_name,
    os.sequence,
    os.status,
    os.started_at,
    os.completed_at,
    os.note,
    os.reject_reason,
    os.is_parallel,
    os.created_at,
    os.updated_at,
    COALESCE(c.name, jo.customer_name, '') AS customer_name,
    COALESCE(c.phone, jo.raw_data->>'customerPhone', '') AS customer_phone,
    COALESCE(c.email, jo.raw_data->>'customerEmail', '') AS customer_email,
    jo.job_order_number,
    jo.raw_data->>'productType' AS product_type,
    COALESCE(NULLIF(jo.raw_data->>'totalAmount', '')::numeric, 0) AS total_amount,
    EXISTS (
      SELECT 1 FROM public.proofs p WHERE p.order_step_id = os.id
    ) AS has_proof,
    (SELECT count(*) FROM public.proofs p WHERE p.order_step_id = os.id)::integer AS proof_count,
    (SELECT max(uploaded_at) FROM public.proofs p WHERE p.order_step_id = os.id) AS proof_uploaded_at
  FROM public.order_steps os
  JOIN public.departments d ON d.id = os.department_id
  JOIN public.job_orders jo
    ON jo.owner_id = os.owner_id
    AND jo.raw_data->>'id' = os.order_id
  LEFT JOIN public.customers c
    ON c.owner_id = jo.owner_id
    AND c.job_order_number = jo.job_order_number
  WHERE os.owner_id = v_owner_id
    AND os.assigned_staff_id = p_user_id
    AND os.status IN ('Pending', 'In Progress', 'Needs Redo')
  ORDER BY os.sequence;
END;
$$;

REVOKE ALL ON FUNCTION public.get_staff_step_details(uuid) FROM PUBLIC, ANON;
GRANT EXECUTE ON FUNCTION public.get_staff_step_details(uuid) TO AUTHENTICATED;
