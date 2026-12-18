export const ORDER_STATUSES = [
  'New',
  'Pending',
  'Confirmed',
  'In Progress',
  'Quality Check',
  'Ready for Delivery',
  'Completed',
  'On Hold',
  'Cancelled',
]

// Remove every legacy demo/cache key. Workspace data now belongs in Supabase.
if (typeof window !== 'undefined') {
  ['rgSimbulanJobOrdering.v5', 'rgSimbulanJobOrdering.v6', 'rgSimbulanJobOrdering.v7', 'rgSimbulanJobOrdering.v8', 'simbulan.orders.v1'].forEach((key) => localStorage.removeItem(key))
}

const emptyWorkspace = () => ({
  orders: [],
  customers: [],
  staff: [],
  settings: { orderPrefix: 'JO', reminderDays: 2, businessName: 'Simbulan Industries' },
  activity: [],
})

export function loadWorkspace() {
  return emptyWorkspace()
}

// Kept for the existing dashboard API. Supabase is now the persistence layer.
export function saveWorkspace() { }

export function formatMoney(value) {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0)
}

export function formatDate(value, options = { month: 'short', day: 'numeric' }) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-PH', options).format(new Date(`${value}T00:00:00`))
}

export function isOverdue(order) {
  return Boolean(order.dueDate) && !order.isDraft && !['Completed', 'Cancelled'].includes(order.status) && order.dueDate < todayISO()
}

export function compareOrders(left, right, sortBy) {
  if (sortBy === 'status') {
    const leftIndex = ORDER_STATUSES.indexOf(left.status || 'New')
    const rightIndex = ORDER_STATUSES.indexOf(right.status || 'New')
    return (leftIndex === -1 ? ORDER_STATUSES.length : leftIndex)
      - (rightIndex === -1 ? ORDER_STATUSES.length : rightIndex)
  }

  if (sortBy === 'number') {
    const leftNumber = String(left.number || '').match(/(\d+)$/)?.[1]
    const rightNumber = String(right.number || '').match(/(\d+)$/)?.[1]
    if (leftNumber && rightNumber) return Number(leftNumber) - Number(rightNumber)
  }

  if (['dueDate', 'createdAt'].includes(sortBy)) {
    const leftValue = String(left[sortBy] || '')
    const rightValue = String(right[sortBy] || '')
    if (!leftValue && rightValue) return 1
    if (leftValue && !rightValue) return -1
    return leftValue.localeCompare(rightValue)
  }

  return String(left[sortBy] || '').localeCompare(String(right[sortBy] || ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  })
}

export function nextOrderNumber(orders, prefix = 'JO') {
  const year = new Date().getFullYear()
  const shortYear = String(year).slice(2) // "2026" → "26"
  const yearPrefix = `${prefix.toUpperCase()}-${shortYear}-`
  // Only count orders that match the current year's format to avoid
  // legacy numbers (e.g. "2023000") inflating the sequence.
  const latest = orders.reduce((max, order) => {
    if (!order.number?.startsWith(yearPrefix)) return max
    const match = order.number.match(/(\d{4,})$/)
    return match ? Math.max(max, Number(match[1])) : max
  }, 0)
  return `${yearPrefix}${String(latest + 1).padStart(4, '0')}`
}

export function todayISO() {
  return dateOffset(0)
}

export function dateAfterDays(days) {
  return dateOffset(Number(days) || 0)
}

function dateOffset(offset) {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
