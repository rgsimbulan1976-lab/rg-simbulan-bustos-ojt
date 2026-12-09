const OPEN_ORDER_STATUSES = new Set(['New', 'Confirmed', 'In Progress', 'Quality Check', 'Ready for Delivery', 'On Hold'])
const TERMINAL_ORDER_STATUSES = new Set(['Completed', 'Cancelled', 'Done', 'Finished'])
const OPEN_STEP_STATUSES = new Set(['Pending', 'In Progress', 'Needs Redo'])

export function isTerminalOrderStatus(status) {
  return TERMINAL_ORDER_STATUSES.has(status)
}

export function calculateDepartmentWorkload({ orders = [], steps = [], departmentId = 'all', fromDate = '', toDate = '' }) {
  const orderById = new Map(orders.map((order) => [order.order_id, order]))
  const includedOrders = orders.filter((order) => {
    if (!OPEN_ORDER_STATUSES.has(order.status) && !TERMINAL_ORDER_STATUSES.has(order.status)) return false
    const dueDate = order.due_date || ''
    return (!fromDate || dueDate >= fromDate) && (!toDate || dueDate <= toDate)
  })
  const includedOrderIds = new Set(includedOrders.map((order) => order.order_id))
  const relevantSteps = steps.filter((step) => includedOrderIds.has(step.order_id)
    && (departmentId === 'all' || step.department_id === departmentId))
  const stepsByOrderId = new Map()
  for (const step of steps.filter((entry) => includedOrderIds.has(entry.order_id))) {
    const list = stepsByOrderId.get(step.order_id) || []
    list.push(step)
    stepsByOrderId.set(step.order_id, list)
  }
  const date = new Date()
  const today = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const overdueOrderIds = new Set(includedOrders
    .filter((order) => !isTerminalOrderStatus(order.status) && order.due_date && order.due_date < today)
    .map((order) => order.order_id))
  const redoOrderIds = new Set(relevantSteps
    .filter((step) => step.status === 'Needs Redo')
    .map((step) => step.order_id))

  const departments = new Map()
  for (const step of relevantSteps) {
    const item = departments.get(step.department_id) || {
      id: step.department_id,
      name: step.department_name || 'Department',
      pending: 0,
      inProgress: 0,
      completed: 0,
      needsRedo: 0,
      unassigned: 0,
      overdue: 0,
      staff: new Map(),
    }
    if (step.status === 'Pending') item.pending += 1
    if (step.status === 'In Progress') item.inProgress += 1
    if (step.status === 'Completed') item.completed += 1
    if (step.status === 'Needs Redo') item.needsRedo += 1
    if (OPEN_STEP_STATUSES.has(step.status) && !step.assigned_staff_id) item.unassigned += 1
    if (OPEN_STEP_STATUSES.has(step.status) && overdueOrderIds.has(step.order_id)) item.overdue += 1
    if (step.assigned_staff_id && OPEN_STEP_STATUSES.has(step.status)) {
      const staff = item.staff.get(step.assigned_staff_id) || {
        id: step.assigned_staff_id,
        name: step.staff_name || 'Staff',
        activeSteps: 0,
      }
      staff.activeSteps += 1
      item.staff.set(step.assigned_staff_id, staff)
    }
    departments.set(step.department_id, item)
  }

  return {
    metrics: {
      pendingOrders: new Set(relevantSteps.filter((step) => step.status === 'Pending').map((step) => step.order_id)).size,
      inProgressOrders: new Set(relevantSteps.filter((step) => step.status === 'In Progress').map((step) => step.order_id)).size,
      completedOrders: departmentId === 'all'
        ? includedOrders.filter((order) => ['Completed', 'Done', 'Finished'].includes(order.status)).length
        : new Set(relevantSteps.filter((step) => step.status === 'Completed').map((step) => step.order_id)).size,
      awaitingReviewOrders: new Set(relevantSteps
        .filter((step) => step.status === 'Completed' && !step.approved_at)
        .map((step) => step.order_id)).size,
      needsRedoOrders: redoOrderIds.size,
      overdueOrders: overdueOrderIds.size,
      unassignedTasks: relevantSteps.filter((step) => OPEN_STEP_STATUSES.has(step.status) && !step.assigned_staff_id).length,
    },
    departments: [...departments.values()].map((item) => ({
      ...item,
      staff: [...item.staff.values()].sort((left, right) => left.name.localeCompare(right.name)),
    })).sort((left, right) => left.name.localeCompare(right.name)),
    delayedSteps: relevantSteps.filter((step) => OPEN_STEP_STATUSES.has(step.status) && overdueOrderIds.has(step.order_id))
      .map((step) => ({ ...step, order: orderById.get(step.order_id) })),
    reviewSteps: relevantSteps.filter((step) => step.status === 'Completed' && !step.approved_at)
      .map((step) => ({ ...step, order: orderById.get(step.order_id) })),
    scheduledOrders: includedOrders.map((order) => {
      const route = (stepsByOrderId.get(order.order_id) || []).sort((left, right) => left.sequence - right.sequence)
      const currentStep = route.find((step) => OPEN_STEP_STATUSES.has(step.status))
      return {
        ...order,
        route,
        requiredDepartments: [...new Set(route.map((step) => step.department_name || 'Department'))],
        currentDepartment: currentStep?.department_name || '',
        currentStepStatus: currentStep?.status || (order.status === 'Completed' ? 'Completed' : 'Not started'),
      }
    }).sort((left, right) => String(left.due_date || '9999-12-31').localeCompare(String(right.due_date || '9999-12-31'))),
  }
}
