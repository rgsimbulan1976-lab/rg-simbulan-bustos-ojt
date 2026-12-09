const CURRENT_WORKLOAD_FIELDS = [
  'pending_assignments',
  'in_progress_assignments',
  'paused_assignments',
  'needs_redo_assignments',
  'overdue_assignments',
  'awaiting_review_assignments',
]

function numberValue(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export function aggregateAccountabilityRows(rows = []) {
  const staffById = new Map()
  const departmentsById = new Map()

  for (const row of rows) {
    const staff = staffById.get(row.staff_id) || {
      staff_id: row.staff_id,
      staff_name: row.staff_name || 'Staff',
      departments: new Set(),
      completed_steps: 0,
      rework_events: 0,
      active_seconds: 0,
      active_data_available: false,
      active_steps: 0,
      active_duration_total: 0,
      average_active_seconds: null,
      current_workload: Object.fromEntries(CURRENT_WORKLOAD_FIELDS.map((field) => [field, 0])),
    }
    if (row.department_name) staff.departments.add(row.department_name)
    staff.completed_steps += numberValue(row.completed_steps)
    staff.rework_events += numberValue(row.rework_events)
    staff.active_seconds += numberValue(row.active_seconds)
    if (row.active_seconds != null) staff.active_data_available = true
    staff.active_steps += numberValue(row.active_steps)
    if (row.average_active_seconds != null) {
      staff.active_duration_total += numberValue(row.average_active_seconds) * numberValue(row.active_steps)
    }
    for (const field of CURRENT_WORKLOAD_FIELDS) {
      staff.current_workload[field] += numberValue(row[field])
    }
    staffById.set(row.staff_id, staff)

    const department = departmentsById.get(row.department_id) || {
      department_id: row.department_id,
      department_name: row.department_name || 'Department',
      staff_ids: new Set(),
      completed_steps: 0,
      rework_events: 0,
      current_assignments: 0,
      overdue_assignments: 0,
    }
    department.staff_ids.add(row.staff_id)
    department.completed_steps += numberValue(row.completed_steps)
    department.rework_events += numberValue(row.rework_events)
    department.current_assignments += CURRENT_WORKLOAD_FIELDS
      .filter((field) => field !== 'overdue_assignments')
      .reduce((sum, field) => sum + numberValue(row[field]), 0)
    department.overdue_assignments += numberValue(row.overdue_assignments)
    departmentsById.set(row.department_id, department)
  }

  const staff = [...staffById.values()]
    .map((row) => ({
      ...row,
      departments: [...row.departments].sort().join(', ') || '—',
      average_active_seconds: row.active_steps
        ? row.active_duration_total / row.active_steps
        : null,
    }))
    .sort((left, right) => left.staff_name.localeCompare(right.staff_name))
  const departments = [...departmentsById.values()]
    .map(({ staff_ids, ...row }) => ({ ...row, staff_count: staff_ids.size }))
    .sort((left, right) => left.department_name.localeCompare(right.department_name))

  return { staff, departments }
}

export function formatDurationSeconds(value) {
  if (value == null || !Number.isFinite(Number(value)) || Number(value) < 0) return '—'
  const totalMinutes = Math.round(Number(value) / 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (!hours) return `${minutes}m`
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`
}

export function safeCsvCell(value) {
  let text = String(value ?? '')
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}
