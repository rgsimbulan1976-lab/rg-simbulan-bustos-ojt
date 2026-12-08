-- A department may be assigned to multiple staff members. Keep the existing
-- (staff_id, department_id) primary key so each staff-department pair is unique.

do $$
declare
  unique_constraint record;
  unique_index record;
begin
  for unique_constraint in
    select constraint_row.conname
    from pg_constraint as constraint_row
    where constraint_row.conrelid = 'public.staff_departments'::regclass
      and constraint_row.contype = 'u'
      and cardinality(constraint_row.conkey) = 1
      and exists (
        select 1
        from pg_attribute as column_row
        where column_row.attrelid = constraint_row.conrelid
          and column_row.attnum = constraint_row.conkey[1]
          and column_row.attname = 'department_id'
      )
  loop
    execute format('alter table public.staff_departments drop constraint %I', unique_constraint.conname);
  end loop;

  for unique_index in
    select index_row.indexrelid::regclass as index_name
    from pg_index as index_row
    where index_row.indrelid = 'public.staff_departments'::regclass
      and index_row.indisunique
      and not index_row.indisprimary
      and index_row.indnkeyatts = 1
      and not exists (
        select 1
        from pg_constraint as constraint_row
        where constraint_row.conindid = index_row.indexrelid
      )
      and exists (
        select 1
        from pg_attribute as column_row
        where column_row.attrelid = index_row.indrelid
          and column_row.attnum = index_row.indkey[0]
          and column_row.attname = 'department_id'
      )
  loop
    execute format('drop index %s', unique_index.index_name);
  end loop;
end
$$;
