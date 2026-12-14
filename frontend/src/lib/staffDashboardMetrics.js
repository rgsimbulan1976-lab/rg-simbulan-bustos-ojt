function dateKey(value) {
  if (!value) return ''
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10)
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function isOpenStep(step) {
  return ['Pending', 'In Progress', 'Needs Redo'].includes(step.status)
}

function isOrderOpen(order) {
  return !['Completed', 'Cancelled'].includes(order?.status)
}

function isOverdueStep(step, order, todayKey) {
  const dueDate = dateKey(order?.dueDate)
  return isOpenStep(step)
    && isOrderOpen(order)
    && Boolean(dueDate)
    && dueDate < todayKey
}

function compareDueDate(left, right) {
  return String(left.order.dueDate).localeCompare(String(right.order.dueDate))
}

function getPercentages(items, total) {
  if (!total) return items.map(() => 0)
  const percentages = items.map((item) => Math.floor(item.count * 100 / total))
  let remainder = 100 - percentages.reduce((sum, value) => sum + value, 0)
  const byRemainder = items
    .map((item, index) => ({ index, fraction: item.count * 100 / total - percentages[index] }))
    .sort((left, right) => right.fraction - left.fraction)
  for (let index = 0; index < remainder; index += 1) percentages[byRemainder[index].index] += 1
  return percentages
}

export function getStaffDashboardMetrics(rows, staffUserId, today = new Date()) {
  const todayKey = dateKey(today)
  const yesterday = new Date(`${todayKey}T12:00:00`)
  yesterday.setDate(yesterday.getDate() - 6)
  const weekStartKey = dateKey(yesterday)
  const assignedRows = staffUserId
    ? rows.filter(({ step }) => step.assigned_staff_id === staffUserId)
    : []
  const counts = {
    pending: 0,
    active: 0,
    paused: 0,
    needsRedo: 0,
    overdue: 0,
    completed: 0,
  }
  const breakdown = [
    { key: 'pending', label: 'Pending', filter: 'pending', icon: '…', tone: 'pending', count: 0 },
    { key: 'active', label: 'Active', filter: 'in-progress', icon: '▶', tone: 'active', count: 0 },
    { key: 'paused', label: 'Paused', filter: 'paused', icon: 'Ⅱ', tone: 'paused', count: 0 },
    { key: 'needsRedo', label: 'Needs redo', filter: 'needs-redo', icon: '↻', tone: 'redo', count: 0 },
    { key: 'completed', label: 'Served', filter: 'completed', icon: '✓', tone: 'completed', count: 0 },
  ]
  const dailyCompletionCounts = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(`${weekStartKey}T12:00:00`)
    date.setDate(date.getDate() + index)
    const key = dateKey(date)
    return {
      date: key,
      label: new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date),
      count: 0,
    }
  })

  let completedToday = 0
  const classifiedRows = assignedRows.map((row) => {
    const { step, order } = row
    const overdue = isOverdueStep(step, order, todayKey)
    let category

    if (step.status === 'Needs Redo') {
      counts.needsRedo += 1
      category = 'needsRedo'
    } else if (step.status === 'Pending' || step.status === 'Locked') {
      counts.pending += 1
      category = 'pending'
    } else if (step.status === 'In Progress' && step.paused_at != null) {
      counts.paused += 1
      category = 'paused'
    } else if (step.status === 'In Progress') {
      counts.active += 1
      category = 'active'
    } else if (step.status === 'Completed') {
      counts.completed += 1
      category = 'completed'
    }

    if (overdue) counts.overdue += 1
    if (step.status === 'Completed' && dateKey(step.completed_at) === todayKey) completedToday += 1
    if (step.status === 'Completed' && step.completed_at) {
      const completedDate = dateKey(step.completed_at)
      const day = dailyCompletionCounts.find((entry) => entry.date === completedDate)
      if (day) day.count += 1
    }

    return { ...row, overdue, category }
  })

  const percentageValues = getPercentages(breakdown.map((item) => ({
    ...item,
    count: classifiedRows.filter((row) => row.category === item.key).length,
  })), assignedRows.length)
  const statusBreakdown = breakdown.map((item, index) => ({
    ...item,
    count: classifiedRows.filter((row) => row.category === item.key).length,
    percentage: percentageValues[index],
  }))
  const openRows = classifiedRows.filter(({ step, order }) => isOpenStep(step) && isOrderOpen(order))
  const overdueSteps = openRows
    .filter(({ overdue }) => overdue)
    .sort(compareDueDate)
    .map((row) => ({ ...row, ...row.step }))
  const upcomingSteps = openRows
    .filter(({ order }) => {
      const dueDate = dateKey(order?.dueDate)
      return isOrderOpen(order) && dueDate && dueDate >= todayKey
    })
    .sort(compareDueDate)
    .map((row) => ({ ...row, ...row.step }))
  const nextDeadline = upcomingSteps[0] || null
  const oldestOverdue = overdueSteps[0] || null
  const completedThisWeek = classifiedRows.filter(({ step }) => (
    step.status === 'Completed'
    && dateKey(step.completed_at) >= weekStartKey
    && dateKey(step.completed_at) <= todayKey
  )).length
  const dashboardCounts = {
    assignedOrders: new Set(assignedRows.map(({ order }) => order?.id).filter(Boolean)).size,
    activeSteps: counts.pending + counts.active + counts.paused + counts.needsRedo,
    completedToday,
    dueToday: openRows.filter(({ order, step }) => (
      dateKey(order?.dueDate) === todayKey && isOrderOpen(order) && isOpenStep(step)
    )).length,
    overdue: counts.overdue,
  }

  return {
    assignedRows,
    total: assignedRows.length,
    counts,
    dashboardCounts,
    completion: assignedRows.length ? counts.completed / assignedRows.length * 100 : 0,
    completedThisWeek,
    nextDeadline,
    oldestOverdue,
    overdueSteps: overdueSteps.slice(0, 3),
    upcomingSteps,
    statusBreakdown,
    dailyCompletionCounts,
  }
}

export function getStaffScheduleOrders(rows) {
  const rowsByOrder = new Map()
  for (const { order, step } of rows) {
    if (!order) continue
    const entry = rowsByOrder.get(order.id) || { order, steps: [] }
    entry.steps.push(step)
    rowsByOrder.set(order.id, entry)
  }

  return [...rowsByOrder.values()]
    .map(({ order, steps }) => {
      const scheduleStep = steps.find((step) => step.status === 'Needs Redo')
        || steps.find((step) => step.status === 'In Progress')
        || steps.find((step) => ['Pending', 'Locked'].includes(step.status))
        || steps[steps.length - 1]
      const scheduleStatus = order.status
        ? ['Completed', 'Cancelled'].includes(order.status)
          ? 'Served'
          : ['New', 'Confirmed'].includes(order.status)
            ? 'Pending'
            : 'Active'
        : steps.every((step) => step.status === 'Completed')
          ? 'Served'
          : steps.some((step) => ['In Progress', 'Needs Redo'].includes(step.status))
            ? 'Active'
            : 'Pending'
      const departments = [...new Set(steps.map((step) => step.department?.name).filter(Boolean))]
      return { ...order, scheduleStatus, scheduleStep, departments }
    })
    .sort((left, right) => (
      String(left.dueDate || '9999-12-31').localeCompare(String(right.dueDate || '9999-12-31'))
    ))
}

export function getStaffJobOrderOverview(rows, today = new Date()) {
  const ordersById = new Map()
  for (const { order, step } of rows) {
    if (!order?.id || !step) continue
    const entry = ordersById.get(order.id) || { order, steps: [] }
    entry.steps.push(step)
    ordersById.set(order.id, entry)
  }

  const assignedOrders = [...ordersById.values()]
  const todayKey = dateKey(today)
  return {
    total: assignedOrders.length,
    inProgress: assignedOrders.filter(({ steps }) => (
      steps.some((step) => ['In Progress', 'Needs Redo'].includes(step.status))
    )).length,
    overdue: assignedOrders.filter(({ order, steps }) => {
      const dueDate = dateKey(order.dueDate)
      return isOrderOpen(order)
        && Boolean(dueDate)
        && dueDate < todayKey
        && steps.some((step) => step.status !== 'Completed')
    }).length,
    completed: assignedOrders.filter(({ steps }) => (
      steps.every((step) => step.status === 'Completed')
    )).length,
  }
}
