import test from 'node:test'
import assert from 'node:assert/strict'
import { getStaffDashboardMetrics, getStaffJobOrderOverview, getStaffScheduleOrders } from './staffDashboardMetrics.js'

const STAFF_ID = 'staff-1'

function row(id, status, dueDate, extra = {}) {
  return {
    order: { id: `order-${id}`, number: id, dueDate },
    step: { id, status, assigned_staff_id: STAFF_ID, ...extra },
  }
}

test('counts completed staff steps regardless of legacy review outcome', () => {
  const rows = [
    row('pending-overdue', 'Pending', '2026-12-08'),
    row('active-today', 'In Progress', '2026-12-09'),
    row('paused-overdue', 'In Progress', '2026-12-01', { paused_at: '2026-12-02' }),
    row('redo', 'Needs Redo', '2026-12-10'),
    row('review', 'Completed', '2026-12-08', { review_outcome: null }),
    row('approved', 'Completed', '2026-12-08', { review_outcome: 'approved' }),
    row('rejected-completed', 'Completed', '2026-12-08', { review_outcome: 'rejected' }),
  ]

  const metrics = getStaffDashboardMetrics(rows, STAFF_ID, '2026-12-09')

  assert.deepEqual(metrics.counts, {
    pending: 1,
    active: 1,
    paused: 1,
    needsRedo: 1,
    overdue: 2,
    completed: 3,
  })
  assert.equal(metrics.dashboardCounts.dueToday, 1)
  assert.equal(metrics.dashboardCounts.overdue, 2)
  assert.equal(metrics.completion, 3 / rows.length * 100)
  assert.equal(metrics.nextDeadline.step.id, 'active-today')
  assert.equal(metrics.oldestOverdue.step.id, 'paused-overdue')
  assert.equal(metrics.statusBreakdown.length, 5)
  assert.equal(metrics.statusBreakdown.find(({ key }) => key === 'pending').count, 1)
  assert.equal(metrics.statusBreakdown.find(({ key }) => key === 'paused').count, 1)
  assert.equal(metrics.statusBreakdown.find(({ key }) => key === 'completed').count, 3)
  assert.equal(metrics.statusBreakdown.reduce((sum, item) => sum + item.count, 0), metrics.total)
  assert.equal(metrics.statusBreakdown.reduce((sum, item) => sum + item.percentage, 0), 100)
})

test('calculates completion from all completed steps', () => {
  const metrics = getStaffDashboardMetrics([
    row('today-approved', 'Completed', '2026-12-09', {
      review_outcome: 'approved',
      completed_at: '2026-12-09T10:00:00',
    }),
    row('yesterday-awaiting', 'Completed', '2026-12-09', {
      completed_at: '2026-12-08T10:00:00',
    }),
    row('older', 'Completed', '2026-12-09', {
      review_outcome: 'approved',
      completed_at: '2026-12-01T10:00:00',
    }),
  ], STAFF_ID, '2026-12-09')

  assert.equal(metrics.completion, 100)
  assert.equal(metrics.completedThisWeek, 2)
  assert.equal(metrics.dailyCompletionCounts.length, 7)
  assert.deepEqual(metrics.dailyCompletionCounts.slice(-2).map(({ count }) => count), [1, 1])
})

test('returns an empty state shape without fake completion percentages', () => {
  const metrics = getStaffDashboardMetrics([], STAFF_ID, '2026-12-09')
  assert.equal(metrics.total, 0)
  assert.equal(metrics.completion, 0)
  assert.equal(metrics.nextDeadline, null)
  assert.equal(metrics.oldestOverdue, null)
  assert.equal(metrics.statusBreakdown.reduce((sum, item) => sum + item.percentage, 0), 0)
})

test('excludes unassigned steps from every dashboard metric', () => {
  const rows = [
    row('assigned', 'In Progress', '2026-12-09'),
    row('not-assigned', 'Pending', '2026-12-08', { assigned_staff_id: 'staff-2' }),
    row('not-assigned-approved', 'Completed', '2026-12-09', {
      assigned_staff_id: 'staff-2',
      review_outcome: 'approved',
      completed_at: '2026-12-09T10:00:00',
    }),
  ]

  const metrics = getStaffDashboardMetrics(rows, STAFF_ID, '2026-12-09')

  assert.equal(metrics.total, 1)
  assert.deepEqual(metrics.counts, {
    pending: 0,
    active: 1,
    paused: 0,
    needsRedo: 0,
    overdue: 0,
    completed: 0,
  })
  assert.equal(metrics.dashboardCounts.assignedOrders, 1)
  assert.equal(metrics.dashboardCounts.activeSteps, 1)
  assert.equal(metrics.dashboardCounts.completedToday, 0)
  assert.equal(metrics.dashboardCounts.dueToday, 1)
  assert.equal(metrics.dashboardCounts.overdue, 0)
  assert.equal(metrics.completion, 0)
  assert.equal(metrics.completedThisWeek, 0)
  assert.equal(metrics.nextDeadline.step.id, 'assigned')
  assert.equal(metrics.statusBreakdown.reduce((sum, item) => sum + item.count, 0), 1)
  assert.equal(metrics.dailyCompletionCounts.reduce((sum, day) => sum + day.count, 0), 0)
  assert.equal(metrics.upcomingSteps.length, 1)
  assert.equal(metrics.overdueSteps.length, 0)
})

test('counts overdue steps by real status and lists due-today and later steps in order', () => {
  const rows = [
    row('overdue-1', 'Pending', '2026-12-08'),
    row('overdue-2', 'In Progress', '2026-12-08'),
    row('due-today', 'In Progress', '2026-12-09'),
    row('upcoming', 'In Progress', '2026-12-10'),
  ]
  rows[1].order.id = rows[0].order.id

  const metrics = getStaffDashboardMetrics(rows, STAFF_ID, '2026-12-09')

  assert.equal(metrics.dashboardCounts.assignedOrders, 3)
  assert.equal(metrics.dashboardCounts.overdue, 2)
  assert.equal(metrics.dashboardCounts.dueToday, 1)
  assert.equal(metrics.overdueSteps.length, 2)
  assert.equal(metrics.statusBreakdown.find(({ key }) => key === 'active').count, 3)
  assert.equal(metrics.statusBreakdown.reduce((sum, item) => sum + item.count, 0), metrics.total)
  assert.deepEqual(metrics.upcomingSteps.map(({ step }) => step.id), ['due-today', 'upcoming'])
  assert.equal(metrics.nextDeadline.step.id, 'due-today')
})

test('limits the overdue preview to three while preserving the full count', () => {
  const rows = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].map((dueDate, index) => (
    row(`overdue-${index}`, 'Pending', dueDate)
  ))

  const metrics = getStaffDashboardMetrics(rows, STAFF_ID, '2026-12-09')

  assert.equal(metrics.counts.overdue, 4)
  assert.equal(metrics.overdueSteps.length, 3)
  assert.deepEqual(metrics.overdueSteps.map(({ step }) => step.id), ['overdue-0', 'overdue-1', 'overdue-2'])
})

test('keeps assigned locked steps in the pending breakdown', () => {
  const metrics = getStaffDashboardMetrics([
    row('locked', 'Locked', '2026-12-10'),
  ], STAFF_ID, '2026-12-09')

  assert.equal(metrics.statusBreakdown.find(({ key }) => key === 'pending').count, 1)
  assert.equal(metrics.statusBreakdown.reduce((sum, item) => sum + item.count, 0), metrics.total)
  assert.equal(metrics.statusBreakdown.reduce((sum, item) => sum + item.percentage, 0), 100)
})

test('builds a schedule from only the supplied staff-assigned steps', () => {
  const order = { id: 'order-1', number: 'JO-1', dueDate: '2026-12-10' }
  const rows = [
    { order, step: { id: 'step-1', status: 'Completed', department: { name: 'CNC' } } },
    { order, step: { id: 'step-2', status: 'In Progress', department: { name: 'Assembly' } } },
  ]

  const schedule = getStaffScheduleOrders(rows)

  assert.equal(schedule.length, 1)
  assert.equal(schedule[0].scheduleStatus, 'Active')
  assert.equal(schedule[0].scheduleStep.id, 'step-2')
  assert.deepEqual(schedule[0].departments, ['CNC', 'Assembly'])
})

test('uses the Job Order status for schedule tabs when staff steps are complete', () => {
  const order = { id: 'order-2', number: 'JO-2', dueDate: '2026-12-09', status: 'In Progress' }
  const schedule = getStaffScheduleOrders([
    { order, step: { id: 'step-3', status: 'Completed', department: { name: 'CNC' } } },
  ])

  assert.equal(schedule[0].scheduleStatus, 'Active')
  assert.equal(schedule[0].scheduleStep.id, 'step-3')
})

test('Job Order overview counts distinct assigned orders and their staff steps', () => {
  const rows = [
    row('active', 'In Progress', '2026-12-09'),
    row('finished-step', 'Completed', '2026-12-09'),
    row('completed', 'Completed', '2026-12-08'),
    row('pending', 'Pending', '2026-12-08'),
    row('cancelled', 'Pending', '2026-12-08'),
  ]
  rows[1].order = rows[0].order
  rows[4].order.status = 'Cancelled'

  assert.deepEqual(getStaffJobOrderOverview(rows, '2026-12-10'), {
    total: 4,
    inProgress: 1,
    overdue: 2,
    completed: 1,
  })
})
