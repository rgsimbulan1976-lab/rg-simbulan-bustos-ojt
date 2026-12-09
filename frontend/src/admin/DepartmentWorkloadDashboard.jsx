import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { calculateDepartmentWorkload, isTerminalOrderStatus } from './departmentWorkload'

function dateOffset(days) {
  const date = new Date()
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() + days)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function createDemoData() {
  const departments = [
    { id: 'demo-cnc', name: 'CNC', sort_order: 1 },
    { id: 'demo-lamination', name: 'Lamination', sort_order: 2 },
    { id: 'demo-assembly', name: 'Assembly', sort_order: 3 },
  ]
  const orderRows = [
    ['demo-jo-1001', 'JO-2601', 'Mira Santos', 'Reception signage', 'In Progress', -3, null],
    ['demo-jo-1002', 'JO-2602', 'Rafael Cruz', 'Storefront graphics', 'In Progress', -1, null],
    ['demo-jo-1003', 'JO-2603', 'Lina Reyes', 'Product display', 'New', 1, null],
    ['demo-jo-1004', 'JO-2604', 'Tomas Valdez', 'Event backdrop', 'Quality Check', 2, null],
    ['demo-jo-1005', 'JO-2605', 'Ana Flores', 'Acrylic menu board', 'In Progress', 3, null],
    ['demo-jo-1006', 'JO-2606', 'Paolo Diaz', 'Directional signs', 'Completed', -2, -3],
  ].map(([id, number, customer, service, status, dueOffset, completedOffset]) => ({
    order_id: id,
    raw_data: { id, number },
    job_order_number: number,
    status,
    due_date: dateOffset(dueOffset),
    created_on: dateOffset(-10),
    completed_on: completedOffset == null ? null : dateOffset(completedOffset),
    customer_name: customer,
    service,
  }))
  const staff = [
    { user_id: 'demo-staff-1', display_name: 'Jamie Santos', email: 'jamie@example.test' },
    { user_id: 'demo-staff-2', display_name: 'Alex Rivera', email: 'alex@example.test' },
  ]
  const approvedAt = new Date().toISOString()
  const departmentNameById = new Map(departments.map((department) => [department.id, department.name]))
  const staffNameById = new Map(staff.map((person) => [person.user_id, person.display_name]))
  const steps = [
    { id: 'demo-step-1', order_id: 'demo-jo-1001', order_number: 'JO-2601', department_id: 'demo-cnc', sequence: 1, status: 'Pending', assigned_staff_id: null },
    { id: 'demo-step-2', order_id: 'demo-jo-1001', order_number: 'JO-2601', department_id: 'demo-lamination', sequence: 2, status: 'Locked', assigned_staff_id: null },
    { id: 'demo-step-3', order_id: 'demo-jo-1002', order_number: 'JO-2602', department_id: 'demo-lamination', sequence: 1, status: 'Needs Redo', assigned_staff_id: 'demo-staff-1' },
    { id: 'demo-step-4', order_id: 'demo-jo-1003', order_number: 'JO-2603', department_id: 'demo-assembly', sequence: 1, status: 'Pending', assigned_staff_id: null },
    { id: 'demo-step-5', order_id: 'demo-jo-1004', order_number: 'JO-2604', department_id: 'demo-cnc', sequence: 1, status: 'Completed', approved_at: null, completed_at: approvedAt, assigned_staff_id: 'demo-staff-2' },
    { id: 'demo-step-6', order_id: 'demo-jo-1005', order_number: 'JO-2605', department_id: 'demo-assembly', sequence: 1, status: 'In Progress', assigned_staff_id: 'demo-staff-2' },
    { id: 'demo-step-7', order_id: 'demo-jo-1006', order_number: 'JO-2606', department_id: 'demo-lamination', sequence: 1, status: 'Completed', approved_at: approvedAt, completed_at: approvedAt, assigned_staff_id: 'demo-staff-1' },
  ].map((step) => ({
    ...step,
    department_name: departmentNameById.get(step.department_id) || 'Department',
    staff_name: staffNameById.get(step.assigned_staff_id) || '',
  }))
  return { departments, orders: orderRows, steps, staff }
}

function todayKey() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function departmentInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  return String(name).trim().slice(0, 2).toUpperCase() || 'DP'
}

export default function DepartmentWorkloadDashboard({ onViewOrder, onEditOrder }) {
  const [orders, setOrders] = useState([])
  const [steps, setSteps] = useState([])
  const [departments, setDepartments] = useState([])
  const [departmentId, setDepartmentId] = useState('all')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const [activeTab, setActiveTab] = useState('departments')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showDemoData, setShowDemoData] = useState(false)
  const [demoData] = useState(createDemoData)

  useEffect(() => {
    let active = true
    async function load() {
      if (!supabase) {
        setError('Supabase is not configured.')
        setLoading(false)
        return
      }
      setLoading(true)
      try {
        const [ordersResult, stepsResult, departmentsResult, staffResult] = await Promise.all([
          supabase.from('job_orders').select('raw_data,job_order_number,status,due_date,created_on,completed_on,customer_name,service'),
          supabase.from('order_steps').select('id,order_id,order_number,department_id,sequence,status,assigned_staff_id,approved_at,completed_at,updated_at'),
          supabase.from('departments').select('id,name,sort_order').eq('is_active', true).order('sort_order'),
          supabase.from('staff_profiles').select('user_id,display_name,email'),
        ])
        const queryError = ordersResult.error || stepsResult.error || departmentsResult.error || staffResult.error
        if (queryError) throw queryError
        if (!active) return

        const orderRows = (ordersResult.data || []).map((order) => ({
          ...order,
          order_id: order.raw_data?.id,
        })).filter((order) => order.order_id)
        const departmentById = new Map((departmentsResult.data || []).map((department) => [department.id, department.name]))
        const staffById = new Map((staffResult.data || []).map((person) => [person.user_id, person.display_name || person.email || 'Staff']))
        setOrders(orderRows)
        setSteps((stepsResult.data || []).map((step) => ({
          ...step,
          department_name: departmentById.get(step.department_id) || 'Department',
          staff_name: step.staff_name || staffById.get(step.assigned_staff_id) || '',
        })))
        setDepartments(departmentsResult.data || [])
        setError('')
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Unable to load department workload.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [])

  const displayedOrders = showDemoData ? demoData.orders : orders
  const displayedSteps = showDemoData ? demoData.steps : steps
  const displayedDepartments = showDemoData ? demoData.departments : departments
  const workload = useMemo(() => calculateDepartmentWorkload({
    orders: displayedOrders,
    steps: displayedSteps,
    departmentId,
    fromDate,
    toDate,
  }), [displayedOrders, displayedSteps, departmentId, fromDate, toDate])
  const orderById = useMemo(() => new Map(displayedOrders.map((order) => [order.order_id, order])), [displayedOrders])

  const toViewableOrder = (order) => (order ? {
    ...order.raw_data,
    id: order.order_id || order.raw_data?.id,
    number: order.job_order_number || order.raw_data?.number || '',
    customerName: order.customer_name || order.raw_data?.customerName || '',
    dueDate: order.due_date || order.raw_data?.dueDate || '',
    status: order.status || order.raw_data?.status || '',
  } : null)

  const activeFilterCount = (departmentId !== 'all' ? 1 : 0) + (fromDate ? 1 : 0) + (toDate ? 1 : 0)

  const tabs = [
    ['departments', 'Departments', workload.departments.length, false],
    ['overdue', 'Overdue', workload.delayedSteps.length, workload.delayedSteps.length > 0],
    ['review', 'Quality review', workload.reviewSteps.length, false],
    ['schedule', 'Schedule', workload.scheduledOrders.length, false],
  ]

  return <section className="department-workload">
    <div className="department-workload-controls">
      <div className="department-workload-tabs" role="tablist" aria-label="Department workload views">
        {tabs.map(([key, label, count, alert]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            className={`${activeTab === key ? 'is-active' : ''} ${alert ? 'is-alert' : ''}`.trim()}
            onClick={() => setActiveTab(key)}
          >
            <span>{label}</span>
            <b>{count}</b>
          </button>
        ))}
      </div>
      <button
        className={`department-workload-filter-toggle ${showFilters || activeFilterCount > 0 ? 'is-open' : ''}`}
        type="button"
        aria-expanded={showFilters}
        aria-controls="department-workload-filters"
        onClick={() => setShowFilters((current) => !current)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4" /></svg>
        <span>{showFilters ? 'Hide sort & filter' : 'Sort & filter'}</span>
        {activeFilterCount > 0 && <b>{activeFilterCount}</b>}
        <svg className="filter-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>
      </button>
    </div>

    {showFilters && (
      <header className="department-workload-toolbar" id="department-workload-filters">
        <label>Department
          <select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
            <option value="all">All departments</option>
            {displayedDepartments.map((department) => <option value={department.id} key={department.id}>{department.name}</option>)}
          </select>
        </label>
        <label>Due from<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label>
        <label>Due through<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label>
        {activeFilterCount > 0 && (
          <button className="button button-small" type="button" onClick={() => { setDepartmentId('all'); setFromDate(''); setToDate('') }}>Reset</button>
        )}
        {import.meta.env.DEV && <button
          className="button button-small"
          type="button"
          aria-pressed={showDemoData}
          onClick={() => {
            setShowDemoData((current) => !current)
            setDepartmentId('all')
            setFromDate('')
            setToDate('')
          }}
        >{showDemoData ? 'Return to live data' : 'Preview sample data'}</button>}
      </header>
    )}

    {showDemoData && <p className="admin-notice" role="status">Demo preview only. These fictional sample records are not saved to Supabase.</p>}
    {!showDemoData && error && <p className="admin-notice error" role="alert">{error}</p>}
    {!showDemoData && loading ? <p role="status">Loading production workload…</p> : (showDemoData || !error) && <>

      {activeTab === 'departments' && (
        <div className="staff-grid department-workload-cards">
          {workload.departments.map((department) => {
            const hasAlert = department.overdue > 0 || department.needsRedo > 0
            const statusText = department.overdue > 0
              ? `${department.overdue} overdue`
              : department.needsRedo > 0
                ? `${department.needsRedo} redo`
                : 'On track'
            const staffSummary = department.staff.length
              ? department.staff.map((staff) => `${staff.name} (${staff.activeSteps})`).join(' · ')
              : 'No active staff assigned'
            const footerParts = []
            if (department.overdue > 0) footerParts.push(`${department.overdue} overdue`)
            if (department.unassigned > 0) footerParts.push(`${department.unassigned} unassigned`)
            const footerText = footerParts.length ? footerParts.join(' · ') : 'All tasks assigned & on schedule'

            return <section className="surface-card staff-card department-simple-card" key={department.id}>
              <div className="staff-card-header">
                <span className="avatar">{departmentInitials(department.name)}</span>
                <span className={`customer-status ${hasAlert ? 'department-status-alert' : 'customer-status-active'}`}>{statusText}</span>
              </div>
              <h3>{department.name}</h3>
              <p>Department queue</p>
              <small>{staffSummary}</small>
              <div className="staff-card-metrics">
                <span><b>{department.inProgress}</b><small>In progress</small></span>
                <span><b>{department.pending}</b><small>Waiting</small></span>
                <span><b>{department.completed}</b><small>Completed</small></span>
                <span className={department.needsRedo ? 'is-alert' : ''}><b>{department.needsRedo}</b><small>Redo</small></span>
              </div>
              <p className="staff-card-activity">{footerText}</p>
              <button
                className="button button-small staff-card-open"
                type="button"
                onClick={() => {
                  setDepartmentId(department.id)
                  setActiveTab(department.overdue > 0 ? 'overdue' : 'schedule')
                }}
              >
                {department.overdue > 0 ? 'View overdue tasks' : 'View schedule'}
              </button>
            </section>
          })}
          {!workload.departments.length && <p className="surface-card admin-empty">No production steps match these filters.</p>}
        </div>
      )}

      {activeTab === 'overdue' && (
        <section className="surface-card department-workload-delays">
          <header><h2>Delayed production steps</h2><span>{workload.delayedSteps.length} overdue</span></header>
          {workload.delayedSteps.length
            ? <div className="table-scroll"><table className="data-table">
              <thead><tr><th>Job order</th><th>Customer</th><th>Department</th><th>Step status</th><th>Assigned staff</th><th>Due date</th><th /></tr></thead>
              <tbody>{workload.delayedSteps.map((step) => {
                const order = orderById.get(step.order_id)
                const viewableOrder = toViewableOrder(order)
                return <tr key={step.id}>
                  <td>{order?.job_order_number || step.order_number || '—'}</td>
                  <td>{order?.customer_name || '—'}</td>
                  <td>{step.department_name}</td>
                  <td>{step.status}</td>
                  <td>{step.staff_name || 'Unassigned'}</td>
                  <td>{order?.due_date || '—'}</td>
                  <td><button className="link-button" type="button" disabled={showDemoData} onClick={() => viewableOrder && onViewOrder?.(viewableOrder)}>View Job Order</button></td>
                </tr>
              })}</tbody>
            </table></div>
            : <p className="muted">No overdue production steps in the selected range.</p>}
        </section>
      )}

      {activeTab === 'review' && (
        <section className="surface-card department-workload-delays">
          <header><h2>Waiting for quality review</h2><span>{workload.reviewSteps.length} steps</span></header>
          {workload.reviewSteps.length
            ? <div className="table-scroll"><table className="data-table">
              <thead><tr><th>Job order</th><th>Department</th><th>Submitted by</th><th>Submitted</th><th /></tr></thead>
              <tbody>{workload.reviewSteps.map((step) => {
                const order = orderById.get(step.order_id)
                const viewableOrder = toViewableOrder(order)
                return <tr key={step.id}>
                  <td>{order?.job_order_number || step.order_number || '—'}</td>
                  <td>{step.department_name}</td>
                  <td>{step.staff_name || 'Staff'}</td>
                  <td>{step.completed_at ? new Date(step.completed_at).toLocaleString() : '—'}</td>
                  <td><button className="link-button" type="button" disabled={showDemoData} onClick={() => viewableOrder && onViewOrder?.(viewableOrder)}>Review Job Order</button></td>
                </tr>
              })}</tbody>
            </table></div>
            : <p className="muted">No completed steps are waiting for review.</p>}
        </section>
      )}

      {activeTab === 'schedule' && (
        <section className="surface-card department-workload-delays">
          <header><h2>Production schedule</h2><span>Sorted by deadline</span></header>
          {workload.scheduledOrders.length
            ? <div className="table-scroll"><table className="data-table">
              <thead><tr><th>Job order</th><th>Required departments</th><th>Current step</th><th>Expected completion</th><th>Actual completion</th><th /></tr></thead>
              <tbody>{workload.scheduledOrders.map((order) => {
                const sourceOrder = orderById.get(order.order_id)
                const viewableOrder = toViewableOrder(sourceOrder)
                return <tr key={order.order_id}>
                  <td>{order.job_order_number || '—'}</td>
                  <td>{order.requiredDepartments.join(', ') || 'No route'}</td>
                  <td>{order.currentDepartment ? `${order.currentDepartment} · ${order.currentStepStatus}` : order.currentStepStatus}</td>
                  <td>{order.due_date || '—'}</td>
                  <td>{order.completed_on || '—'}</td>
                  <td>
                    <button className="link-button" type="button" disabled={showDemoData} onClick={() => viewableOrder && onViewOrder?.(viewableOrder)}>View</button>
                    {!isTerminalOrderStatus(order.status) && <button className="link-button" type="button" disabled={showDemoData} onClick={() => viewableOrder && onEditOrder?.(viewableOrder)}>Adjust schedule</button>}
                  </td>
                </tr>
              })}</tbody>
            </table></div>
            : <p className="muted">No Job Orders match these filters.</p>}
        </section>
      )}
    </>}
  </section>
}
