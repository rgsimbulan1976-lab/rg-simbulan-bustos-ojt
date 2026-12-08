-- Keep the oldest active staff assignment for each department, release all
-- assignments held by inactive staff, then enforce one active staff owner.

with ranked_assignments as (
  select
    assignment.ctid as assignment_ctid,
    row_number() over (
      partition by assignment.department_id
      order by assignment.created_at asc, assignment.staff_id asc
    ) as assignment_rank
  from public.staff_departments as assignment
  join public.staff_profiles as profile on profile.user_id = assignment.staff_id
  where profile.is_active
)
delete from public.staff_departments as assignment
using ranked_assignments as ranked
where assignment.ctid = ranked.assignment_ctid
  and ranked.assignment_rank > 1;

delete from public.staff_departments as assignment
using public.staff_profiles as profile
where profile.user_id = assignment.staff_id
  and not profile.is_active;

create unique index if not exists staff_departments_one_staff_per_department_idx
  on public.staff_departments (department_id);
