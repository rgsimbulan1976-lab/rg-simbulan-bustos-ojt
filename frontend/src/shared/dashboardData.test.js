import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useDashboardKpis, useDeposits, useOrdersOverTime, useStatusBreakdown } from './dashboardData.js'

function readHook(callback) {
  let result
  function Probe() { result = callback(); return null }
  renderToStaticMarkup(createElement(Probe))
  return result
}
const today = '2026-01-02'
const orders = [
  { createdAt: '2025-12-31', status: 'Confirmed', dueDate: '2026-01-02', paymentHistory: [{ date: '2025-12-31', amount: 1000 }, { date: '2026-01-01', amount: 1500 }] },
  { createdAt: '2026-01-02', status: 'In Progress', dueDate: '2025-12-30', paymentHistory: [{ date: '2026-01-02', amount: '500' }] },
  { createdAt: '2026-01-02', status: 'Completed', dueDate: '2025-12-30' },
  { createdAt: '2026-01-02', status: 'Cancelled', dueDate: '2025-12-30' },
  { createdAt: '2026-01-02', status: 'New', isDraft: true, paymentHistory: [{ date: '2026-01-01', amount: 9000 }] },
]

test('date ranges cross the year boundary and exclude drafts', () => {
  const days = readHook(() => useOrdersOverTime(orders, 7, today))
  assert.equal(days.length, 7)
  assert.equal(days[0].date, '2025-12-27')
  assert.equal(days.at(-1).value, 3)
  assert.equal(days.reduce((sum, day) => sum + day.value, 0), 4)
  assert.equal(readHook(() => useOrdersOverTime([], 90, today)).length, 90)
})
test('payments use their date and count, not the job creation date', () => {
  const months = readHook(() => useDeposits(orders, 6, today))
  assert.equal(months.at(-1).date, '2026-01')
  assert.equal(months.at(-1).value, 2000)
  assert.equal(months.at(-1).count, 2)
  assert.equal(months.at(-2).value, 1000)
  assert.equal(months.at(-1).current, true)
})
test('undated deposits never become fabricated dated payments', () => {
  const months = readHook(() => useDeposits([{ deposit: 9000, createdAt: today }], 3, today))
  assert.equal(months.reduce((sum, month) => sum + month.value, 0), 0)
})
test('status breakdown excludes drafts and preserves completed legacy labels', () => {
  const statuses = readHook(() => useStatusBreakdown([...orders, { status: 'Finished' }]))
  assert.equal(statuses.find((row) => row.status === 'Completed').value, 2)
  assert.equal(statuses.reduce((sum, row) => sum + row.value, 0), 5)
})
test('KPIs exclude terminal orders and do not invent approval counts', () => {
  const kpis = readHook(() => useDashboardKpis(orders, 'admin', today))
  assert.equal(kpis[0].value, 2)
  assert.equal(kpis[1].value, '1 / 1')
  assert.equal(kpis[1].warning, true)
  assert.match(kpis[2].trend, /100.0%/)
  assert.equal(kpis[3].value, '—')
  assert.equal(readHook(() => useDashboardKpis(orders, 'secretary', today))[3].label, 'My Open Orders')
})
test('empty datasets stay empty without NaN or infinite percentage changes', () => {
  const kpis = readHook(() => useDashboardKpis([], 'secretary', today))
  assert.equal(kpis[0].value, 0)
  assert.equal(kpis[1].warning, false)
  assert.equal(kpis[2].trend, 'No collections this month')
})
