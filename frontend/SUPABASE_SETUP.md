# Supabase setup

1. Create a project in Supabase.
2. In **SQL Editor**, run `supabase/schema.sql`, then `supabase/002_normalized_tables.sql`, then `supabase/003_job_order_primary_key.sql`, then `supabase/004_remove_job_order_source_id.sql`, then `supabase/005_reorder_job_order_columns.sql`, then `supabase/007_customer_job_order_number.sql`.
3. In **Authentication > Users**, create your secretary and administrator accounts with email and password.
4. For an administrator, add this user metadata in the Supabase dashboard:

```json
{ "role": "admin" }
```

Users without that value are treated as secretaries.

5. Copy `.env.example` to `.env.local`, then add the Project URL and Publishable key from the Supabase **Connect** panel.
6. Restart Vite after changing `.env.local`.

The app saves the complete workspace per signed-in user in `app_workspaces`; this is the source of truth. Saving or deleting records in the app updates this workspace, and the database trigger rebuilds the readable `customers`, `job_orders`, `job_order_items`, `job_order_department_steps`, `activity_logs`, and `workspace_settings` tables. Customer rows are created by this trigger; the frontend does not write them separately. Do not delete rows only from those mirrored tables: those changes are not written back to `app_workspaces` and may be restored on the next save. Department completion images are uploaded to the `department-proofs` Storage bucket and their URLs are saved with the job order.

`supabase/006_clear_temporary_data.sql` is a destructive reset that permanently deletes all application data for every user, while preserving Supabase accounts, the database schema, and Storage files. Run it only when you intend to clear every user's workspace.

Do not put a Supabase `service_role` key in `.env.local` or frontend code.
