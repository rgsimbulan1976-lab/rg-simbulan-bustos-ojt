import { useMemo } from 'react'

export const STATUSES = ['New', 'Confirmed', 'In Progress', 'Quality Check', 'Ready for Delivery', 'Completed', 'On Hold', 'Cancelled']
export const statusKey = (status) => status.toLowerCase().replaceAll(' ', '-')
export const money = (value) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 0 }).format(value)
export const dateKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
export const activeOrder = (order) => !order.isDraft && !['Completed', 'Finished', 'Cancelled'].includes(order.status)
const amount = (value) => Number.isFinite(Number(value)) ? Number(value) : 0
const key = (value) => String(value || '').slice(0, 10)
const visible = (orders) => orders.filter((order) => !order.isDraft)

// Derive from the workspace already fetched under RLS; no duplicate full-table requests.
export function useOrdersOverTime(orders, range, today) {
  return useMemo(() => {
    const counts = new Map()
    visible(orders).forEach((order) => counts.set(key(order.createdAt), (counts.get(key(order.createdAt)) || 0) + 1))
    return Array.from({ length: range }, (_, index) => {
      const date = new Date(`${today}T12:00:00`)
      date.setDate(date.getDate() - range + index + 1)
      const day = dateKey(date)
      return { date: day, label: date.toLocaleDateString('en', range === 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' }), value: counts.get(day) || 0 }
    })
  }, [orders, range, today])
}

const BREAKDOWN_STATUSES = ['New', 'Pending', 'In Progress', 'Ready for Delivery', 'Served', 'Cancelled']

export function useStatusBreakdown(orders) {
  return useMemo(() => BREAKDOWN_STATUSES.map((status) => {
    const dbStatus = status === 'Served' ? 'Completed' : status
    return { status, value: visible(orders).filter((order) => (order.status === 'Finished' ? 'Completed' : order.status || 'New') === dbStatus).length }
  }), [orders])
}

export function useDeposits(orders, months, today) {
  return useMemo(() => {
    const payments = visible(orders).flatMap((order) => Array.isArray(order.paymentHistory) ? order.paymentHistory : [])
    return Array.from({ length: months }, (_, index) => {
      const date = new Date(`${today.slice(0, 7)}-01T12:00:00`)
      date.setMonth(date.getMonth() - months + index + 1)
      const month = dateKey(date).slice(0, 7)
      const rows = payments.filter((payment) => key(payment.date).startsWith(month))
      return { date: month, label: date.toLocaleDateString('en', { month: 'short' }), value: rows.reduce((sum, payment) => sum + amount(payment.amount), 0), count: rows.length, current: month === today.slice(0, 7) }
    })
  }, [orders, months, today])
}

export function useDashboardKpis(orders, role, today) {
  const collections = useDeposits(orders, 6, today)
  const daily = useOrdersOverTime(orders, 14, today)
  return useMemo(() => {
    const open = orders.filter(activeOrder)
    const dueToday = open.filter((order) => key(order.dueDate) === today).length
    const overdue = open.filter((order) => order.dueDate && key(order.dueDate) < today).length
    const previous = collections.at(-2)?.value || 0
    const current = collections.at(-1)?.value || 0
    const trend = previous > 0 ? `${current >= previous ? '↑' : '↓'} ${Math.abs((current - previous) / previous * 100).toFixed(1)}% vs last month` : current > 0 ? 'New collections this month' : 'No collections this month'
    return [
      { label: 'Total Active Orders', value: open.length, note: 'Current open production orders', trend: 'Historical status trend unavailable', points: daily.slice(-7).map((day) => day.value), sparkLabel: 'Orders created in the last 7 days', icon: 'orders' },
      { label: 'Due Today / Overdue', value: `${dueToday} / ${overdue}`, note: 'Due today / past due date', trend: 'Current open orders only', points: [], warning: dueToday + overdue > 0, icon: 'warning' },
      { label: 'Collections This Month', value: money(current), note: 'Recorded payments by payment date', trend, points: collections.map((month) => month.value), sparkLabel: 'Collections over the last 6 months', icon: 'money' },
      role === 'admin'
        // TODO: Wire an approval aggregate when an approval workflow is enabled.
        ? { label: 'Pending Approvals', value: '—', note: 'Approval workflow not enabled', trend: 'Not available yet', points: [], icon: 'approval' }
        : { label: 'My Open Orders', value: open.length, note: 'Open orders in your workspace', trend: 'Historical status trend unavailable', points: daily.slice(-7).map((day) => day.value), sparkLabel: 'Workspace orders created in the last 7 days', icon: 'orders' },
    ]
  }, [orders, role, today, collections, daily])
}
