const OPEN_STEP_STATUSES = new Set(['Pending', 'In Progress', 'Needs Redo'])

export function countOpenDepartmentJobs(steps, departmentIds) {
  const departmentIdSet = new Set(departmentIds)
  return new Set(steps
    .filter((step) => (
      departmentIdSet.has(step.department_id)
      && OPEN_STEP_STATUSES.has(step.status)
      && step.order_id
    ))
    .map((step) => step.order_id)).size
}
