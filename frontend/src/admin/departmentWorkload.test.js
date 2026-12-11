import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateDepartmentWorkload } from './departmentWorkload.js'

test('workload counts actual non-terminal orders and excludes completed orders from overdue', () => {
  const result = calculateDepartmentWorkload({
    orders: [
      { order_id: 'late-open', status: 'In Progress', due_date: '2020-01-01' },
      { order_id: 'late-done', status: 'Completed', due_date: '2020-01-01' },
    ],
    steps: [
      { order_id: 'late-open', department_id: 'cut', department_name: 'Cut', status: 'Pending' },
      { order_id: 'late-done', department_id: 'cut', department_name: 'Cut', status: 'Completed' },
    ],
  })
  assert.equal(result.metrics.pendingOrders, 1)
  assert.equal(result.metrics.overdueOrders, 1)
  assert.equal(result.delayedSteps.length, 1)
})

test('department and due-date filters apply before workload metrics', () => {
  const result = calculateDepartmentWorkload({
    departmentId: 'assembly',
    fromDate: '2026-01-01',
    toDate: '2026-01-31',
    orders: [
      { order_id: 'in-range', status: 'In Progress', due_date: '2026-01-10' },
      { order_id: 'out-of-range', status: 'In Progress', due_date: '2026-02-01' },
    ],
    steps: [
      { order_id: 'in-range', department_id: 'assembly', status: 'In Progress', assigned_staff_id: 'staff-1', staff_name: 'Staff One' },
      { order_id: 'in-range', department_id: 'cut', status: 'Pending' },
      { order_id: 'out-of-range', department_id: 'assembly', status: 'Pending' },
    ],
  })
  assert.equal(result.metrics.inProgressOrders, 1)
  assert.equal(result.metrics.pendingOrders, 0)
  assert.equal(result.departments.length, 1)
  assert.equal(result.departments[0].staff[0].activeSteps, 1)
})

test('completed steps are finished without a separate approval state', () => {
  const result = calculateDepartmentWorkload({
    orders: [{ order_id: 'review', status: 'In Progress', due_date: '2026-01-10' }],
    steps: [
      { order_id: 'review', department_id: 'assembly', status: 'Completed', approved_at: null },
      { order_id: 'review', department_id: 'paint', status: 'Completed', approved_at: '2026-01-10T10:00:00Z' },
    ],
  })
  assert.equal(result.departments.reduce((sum, department) => sum + department.completed, 0), 2)
  assert.equal('reviewSteps' in result, false)
})
