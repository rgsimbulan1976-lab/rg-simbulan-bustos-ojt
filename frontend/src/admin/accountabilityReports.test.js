import test from 'node:test'
import assert from 'node:assert/strict'
import {
  aggregateAccountabilityRows,
  formatDurationSeconds,
  safeCsvCell,
} from './accountabilityReports.js'

test('aggregates workload by current staff and weights active time by completed steps', () => {
  const report = aggregateAccountabilityRows([
    {
      staff_id: 'staff-1',
      staff_name: 'Alex',
      department_id: 'dept-1',
      department_name: 'CNC',
      completed_steps: 2,
      pending_assignments: 1,
      in_progress_assignments: 1,
      paused_assignments: 0,
      needs_redo_assignments: 1,
      overdue_assignments: 1,
      awaiting_review_assignments: 0,
      rework_events: 1,
      active_seconds: 1200,
      active_steps: 2,
      average_active_seconds: 600,
    },
    {
      staff_id: 'staff-1',
      staff_name: 'Alex',
      department_id: 'dept-2',
      department_name: 'Assembly',
      completed_steps: 1,
      pending_assignments: 0,
      in_progress_assignments: 1,
      paused_assignments: 1,
      needs_redo_assignments: 0,
      overdue_assignments: 0,
      awaiting_review_assignments: 0,
      rework_events: 0,
      active_seconds: 1800,
      active_steps: 1,
      average_active_seconds: 1800,
    },
  ])

  assert.equal(report.staff.length, 1)
  assert.equal(report.staff[0].completed_steps, 3)
  assert.equal(report.staff[0].current_workload.in_progress_assignments, 2)
  assert.equal(report.staff[0].current_workload.paused_assignments, 1)
  assert.equal(report.staff[0].average_active_seconds, 1000)
  assert.equal(report.staff[0].departments, 'Assembly, CNC')
  assert.equal(report.departments.length, 2)
  assert.equal(report.departments[0].current_assignments, 2)
})

test('formats durations and preserves empty durations as unavailable', () => {
  assert.equal(formatDurationSeconds(0), '0m')
  assert.equal(formatDurationSeconds(3660), '1h 1m')
  assert.equal(formatDurationSeconds(null), '—')

  const [staff] = aggregateAccountabilityRows([{
    staff_id: 'staff-1',
    staff_name: 'Alex',
    department_id: 'dept-1',
    department_name: 'CNC',
    active_seconds: null,
    active_steps: 0,
    average_active_seconds: null,
  }]).staff
  assert.equal(staff.active_data_available, false)
  assert.equal(staff.average_active_seconds, null)
})

test('CSV export escapes formulas and embedded quotes', () => {
  assert.equal(safeCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`)
  assert.equal(safeCsvCell('Alex "A"'), `"Alex ""A"""`)
})
