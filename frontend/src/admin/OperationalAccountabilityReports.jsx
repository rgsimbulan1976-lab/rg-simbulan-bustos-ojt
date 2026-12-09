import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import {
  aggregateAccountabilityRows,
  formatDurationSeconds,
  safeCsvCell,
} from './accountabilityReports'
import './accountabilityReports.css'

function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function dateBounds(fromDate, toDate) {
  const start = new Date(`${fromDate}T00:00:00`)
  const end = new Date(`${toDate}T00:00:00`)
  end.setDate(end.getDate() + 1)
  return { start: start.toISOString(), end: end.toISOString() }
}

function downloadCsv(filename, rows) {
  const contents = `\uFEFF${rows.map((row) => row.map(safeCsvCell).join(',')).join('\r\n')}`
  const url = URL.createObjectURL(new Blob([contents], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function sum(rows, field) {
  return rows.reduce((total, row) => total + (Number(row[field]) || 0), 0)
}

function ReportBar({ value, max, label }) {
  const width = max > 0 ? Math.max(value > 0 ? 3 : 0, (value / max) * 100) : 0
  return <div className="accountability-bar" role="img" aria-label={`${label}: ${value}`}>
    <span style={{ width: `${width}%` }} />
  </div>
}

export default function AccountabilityReports({ accounts = [], workspace, onViewOrder }) {
  const today = new Date()
  const [fromDate, setFromDate] = useState(localDateKey(new Date(today.getFullYear(), today.getMonth(), 1)))
  const [toDate, setToDate] = useState(localDateKey(today))
  const [departmentId, setDepartmentId] = useState('')
  const [staffId, setStaffId] = useState('')
  const [status, setStatus] = useState('All')
  const [departments, setDepartments] = useState([])
  const [view, setView] = useState('performance')
  const [performanceRows, setPerformanceRows] = useState(null)
  const [delayReport, setDelayReport] = useState(null)
  const [departmentHistory, setDepartmentHistory] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const aggregate = useMemo(
    () => aggregateAccountabilityRows(performanceRows || []),
    [performanceRows],
  )
  const activeWorkload = aggregate.staff.map((staff) => staff.current_workload)
  const metrics = [
    ['Approved production steps', sum(performanceRows || [], 'completed_steps')],
    ['Pending assignments', sum(activeWorkload, 'pending_assignments')],
    ['In progress', sum(activeWorkload, 'in_progress_assignments')],
    ['Paused for dependency', sum(activeWorkload, 'paused_assignments')],
    ['Needs redo', sum(activeWorkload, 'needs_redo_assignments')],
    ['Overdue assignments', sum(activeWorkload, 'overdue_assignments')],
    ['Waiting for quality review', sum(activeWorkload, 'awaiting_review_assignments')],
    ['Recorded rework events', sum(performanceRows || [], 'rework_events')],
  ]

  async function runReports(event) {
    event.preventDefault()
    if (!supabase) {
      setError('Supabase is not configured.')
      return
    }
    if (!fromDate || !toDate || fromDate > toDate) {
      setError('Choose a valid date range.')
      return
    }

    setLoading(true)
    setError('')
    try {
      const bounds = dateBounds(fromDate, toDate)
      const [performanceResult, delayResult, departmentResult] = await Promise.all([
        supabase.rpc('admin_staff_performance_report', {
          p_from: bounds.start,
          p_to: bounds.end,
          p_staff_id: staffId || null,
          p_department_id: departmentId || null,
          p_status: status === 'All' ? null : status,
        }),
        supabase.rpc('admin_production_delay_report', {
          p_from: fromDate,
          p_to: toDate,
          p_department_id: departmentId || null,
        }),
        supabase.from('department_ownership_history')
          .select('id,department_id,department_name,previous_staff_id,new_staff_id,previous_member_ids,new_member_ids,effective_at,reason,changed_by')
          .gte('effective_at', bounds.start)
          .lt('effective_at', bounds.end)
          .order('effective_at', { ascending: false }),
      ])
      const queryError = performanceResult.error || delayResult.error || departmentResult.error
      if (queryError) throw queryError

      const historyRows = departmentResult.data || []
      const accountIds = [...new Set(historyRows.flatMap((row) => [
        row.previous_staff_id,
        row.new_staff_id,
        row.changed_by,
        ...(row.previous_member_ids || []),
        ...(row.new_member_ids || []),
      ]).filter(Boolean))]
      let accountsById = new Map()
      if (accountIds.length) {
        const { data: accountRows, error: accountError } = await supabase
          .from('app_accounts')
          .select('user_id,display_name,email')
          .in('user_id', accountIds)
        if (accountError) throw accountError
        accountsById = new Map((accountRows || []).map((account) => [
          account.user_id,
          account.display_name || account.email || 'Account',
        ]))
      }

      setPerformanceRows(performanceResult.data || [])
      setDelayReport(delayResult.data)
      setDepartmentHistory(historyRows.map((row) => ({
        ...row,
        previous_staff_name: (row.previous_member_ids || [])
          .map((id) => accountsById.get(id))
          .filter(Boolean)
          .join(', ') || accountsById.get(row.previous_staff_id) || '—',
        new_staff_name: (row.new_member_ids || [])
          .map((id) => accountsById.get(id))
          .filter(Boolean)
          .join(', ') || accountsById.get(row.new_staff_id) || '—',
        changed_by_name: accountsById.get(row.changed_by) || '—',
      })))
    } catch (reportError) {
      setError(reportError instanceof Error ? reportError.message : 'Unable to load accountability reports.')
      setPerformanceRows(null)
      setDelayReport(null)
      setDepartmentHistory(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    async function loadDepartments() {
      if (!supabase) {
        setError('Supabase is not configured.')
        return
      }
      const { data, error: loadError } = await supabase
        .from('departments')
        .select('id,name')
        .eq('is_active', true)
        .order('name')
      if (!active) return
      if (loadError) {
        setError(loadError.message)
        return
      }
      setDepartments(data || [])
    }
    void loadDepartments()
    return () => { active = false }
  }, [])

  function exportPerformance() {
    if (!performanceRows) return
    downloadCsv('staff-performance.csv', [[
      'Staff', 'Department', 'Approved steps', 'Pending', 'In progress',
      'Paused', 'Needs redo', 'Overdue', 'Awaiting quality review',
      'Rework events', 'Active time', 'Average active step time',
    ], ...aggregate.staff.map((row) => [
      row.staff_name,
      row.departments,
      row.completed_steps,
      row.current_workload.pending_assignments,
      row.current_workload.in_progress_assignments,
      row.current_workload.paused_assignments,
      row.current_workload.needs_redo_assignments,
      row.current_workload.overdue_assignments,
      row.current_workload.awaiting_review_assignments,
      row.rework_events,
      row.active_data_available ? formatDurationSeconds(row.active_seconds) : '—',
      formatDurationSeconds(row.average_active_seconds),
    ])])
  }

  function exportDelays() {
    if (!delayReport) return
    const rows = delayReport.delayed_steps || []
    downloadCsv('production-delays.csv', [[
      'Job order', 'Customer', 'Due date', 'Department', 'Step status',
      'Assigned staff', 'Days overdue',
    ], ...rows.map((row) => [
      row.order_number,
      row.customer_name,
      row.due_date,
      row.department_name,
      row.step_status,
      row.staff_name,
      row.days_overdue,
    ])])
  }

  function exportDepartmentHistory() {
    if (!departmentHistory) return
    downloadCsv('department-ownership-history.csv', [[
      'Department', 'Previous members', 'New members', 'Effective at', 'Reason', 'Administrator',
    ], ...departmentHistory.map((row) => [
      row.department_name,
      row.previous_staff_name,
      row.new_staff_name,
      new Date(row.effective_at).toLocaleString(),
      row.reason,
      row.changed_by_name,
    ])])
  }

  const maxDepartmentLoad = Math.max(0, ...aggregate.departments.map((row) => row.current_assignments))
  const delayByDate = delayReport?.delays_by_date || []
  const maxDailyDelay = Math.max(0, ...delayByDate.map((row) => Number(row.overdue_job_orders) || 0))

  return <section className="accountability-reports">
    <form className="accountability-filters" onSubmit={runReports}>
      <label className="field">From<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label>
      <label className="field">To<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label>
      <label className="field">Department<select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}><option value="">All departments</option>{departments.map((department) => <option value={department.id} key={department.id}>{department.name}</option>)}</select></label>
      <label className="field">Staff member<select value={staffId} onChange={(event) => setStaffId(event.target.value)}><option value="">All staff</option>{accounts.filter((account) => account.role === 'staff').map((account) => <option value={account.id} key={account.id}>{account.displayName || account.email}</option>)}</select></label>
      <label className="field">Production status<select value={status} onChange={(event) => setStatus(event.target.value)}>{['All', 'Pending', 'In Progress', 'Needs Redo', 'Completed'].map((value) => <option key={value}>{value}</option>)}</select></label>
      <button className="button button-primary" type="submit" disabled={loading}>{loading ? 'Loading reports…' : 'Run reports'}</button>
    </form>

    <nav className="accountability-tabs" aria-label="Accountability report sections">
      {[
        ['performance', 'Staff performance'],
        ['delays', 'Production delays'],
        ['departments', 'Department history'],
      ].map(([value, label]) => <button
        type="button"
        key={value}
        className={view === value ? 'is-selected' : ''}
        aria-pressed={view === value}
        onClick={() => setView(value)}
      >{label}</button>)}
    </nav>

    {error && <p className="admin-notice error" role="alert">{error}</p>}
    {!performanceRows && !loading && !error && <p className="accountability-empty">Choose the date range and filters, then run the reports. Historical metrics use recorded database events; unavailable legacy events are not estimated.</p>}

    {view === 'performance' && performanceRows && <>
      <div className="accountability-summary-grid">
        {metrics.map(([label, value]) => <article className="surface-card" key={label}><span>{label}</span><strong>{value}</strong></article>)}
      </div>
      <section className="surface-card accountability-section">
        <header className="accountability-section-header">
          <div><h2>Department workload comparison</h2><p>Current assignments are a live snapshot; historical completions follow recorded staff activity.</p></div>
        </header>
        {aggregate.departments.length ? <div className="accountability-department-chart">
          {aggregate.departments.map((department) => <div className="accountability-department-row" key={department.department_id}>
            <div><strong>{department.department_name}</strong><small>{department.staff_count} staff · {department.completed_steps} approved steps · {department.current_assignments} current assignments</small></div>
            <ReportBar value={department.current_assignments} max={maxDepartmentLoad} label={`${department.department_name} current workload`} />
          </div>)}
        </div> : <p className="accountability-empty">No staff performance events or current assignments match these filters.</p>}
      </section>
      <section className="surface-card accountability-section">
        <header className="accountability-section-header">
          <div><h2>Staff performance and workload</h2><p>Only current assigned work contributes to workload. Reassigned work remains attributed to the staff member recorded in its events.</p></div>
          <button className="button button-small" type="button" onClick={exportPerformance}>Download CSV</button>
        </header>
        <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Staff</th><th>Department</th><th>Approved steps</th><th>Pending</th><th>In progress</th><th>Paused</th><th>Needs redo</th><th>Overdue</th><th>Quality review</th><th>Rework events</th><th>Active time</th><th>Avg. active step</th></tr></thead>
          <tbody>{aggregate.staff.map((row) => <tr key={row.staff_id}>
            <td>{row.staff_name}</td><td>{row.departments}</td><td>{row.completed_steps}</td>
            <td>{row.current_workload.pending_assignments}</td><td>{row.current_workload.in_progress_assignments}</td>
            <td>{row.current_workload.paused_assignments}</td><td>{row.current_workload.needs_redo_assignments}</td>
            <td>{row.current_workload.overdue_assignments}</td><td>{row.current_workload.awaiting_review_assignments}</td>
            <td>{row.rework_events}</td><td>{row.active_data_available ? formatDurationSeconds(row.active_seconds) : '—'}</td>
            <td>{formatDurationSeconds(row.average_active_seconds)}</td>
          </tr>)}
          {!aggregate.staff.length && <tr><td colSpan="12">No staff records match these filters.</td></tr>}</tbody>
        </table></div>
      </section>
    </>}

    {view === 'delays' && delayReport && <>
      <div className="accountability-summary-grid accountability-delay-cards">
        {[
          ['Overdue Job Orders', delayReport.overdue_job_orders],
          ['Delayed production steps', delayReport.delayed_production_steps],
          ['Waiting for quality approval', delayReport.jobs_waiting_quality_approval],
          ['Waiting for assignment', delayReport.jobs_waiting_assignment],
          ['Waiting for reassignment', delayReport.jobs_waiting_reassignment],
          ['Average active step time', formatDurationSeconds(delayReport.average_active_step_seconds)],
          ['Average completed order duration', delayReport.average_completed_job_duration_days == null ? '—' : `${delayReport.average_completed_job_duration_days} days`],
        ].map(([label, value]) => <article className="surface-card" key={label}><span>{label}</span><strong>{value ?? 0}</strong></article>)}
      </div>
      {delayReport.limitations?.map((message) => <p className="accountability-limitation" key={message}>{message}</p>)}
      <section className="surface-card accountability-section">
        <header className="accountability-section-header">
          <div><h2>Overdue Job Orders by due date</h2><p>Counts open orders past their due date in the selected range.</p></div>
        </header>
        {delayByDate.length ? <div className="accountability-department-chart">
          {delayByDate.map((row) => <div className="accountability-department-row" key={row.date}>
            <div><strong>{row.date}</strong><small>{row.overdue_job_orders} overdue Job Orders</small></div>
            <ReportBar value={Number(row.overdue_job_orders) || 0} max={maxDailyDelay} label={`${row.date} overdue Job Orders`} />
          </div>)}
        </div> : <p className="accountability-empty">No overdue Job Orders in the selected range.</p>}
      </section>
      <section className="surface-card accountability-section">
        <header className="accountability-section-header">
          <div><h2>Observed department bottlenecks</h2><p>These are overdue open steps grouped by department, not a causal or blame assessment.</p></div>
        </header>
        <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Department</th><th>Delayed open steps</th><th>Average days overdue</th></tr></thead>
          <tbody>{(delayReport.department_bottlenecks || []).map((row) => <tr key={row.department_id}><td>{row.department_name}</td><td>{row.delayed_steps}</td><td>{Number(row.average_days_overdue).toFixed(1)}</td></tr>)}
          {!(delayReport.department_bottlenecks || []).length && <tr><td colSpan="3">No observed bottlenecks match these filters.</td></tr>}</tbody>
        </table></div>
      </section>
      <section className="surface-card accountability-section">
        <header className="accountability-section-header">
          <div><h2>Delayed steps for investigation</h2><p>{(delayReport.delayed_steps || []).length} open steps currently linked to overdue orders.</p></div>
          <button className="button button-small" type="button" onClick={exportDelays}>Download CSV</button>
        </header>
        <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Job order</th><th>Customer</th><th>Department</th><th>Step status</th><th>Assigned staff</th><th>Due date</th><th>Days overdue</th><th>Details</th></tr></thead>
          <tbody>{(delayReport.delayed_steps || []).map((row) => <tr key={row.step_id}>
            <td>{row.order_number || row.order_id}</td><td>{row.customer_name || '—'}</td>
            <td>{row.department_name}</td><td>{row.step_status}</td><td>{row.staff_name}</td>
            <td>{row.due_date}</td><td>{row.days_overdue}</td>
            <td><button className="link-button" type="button" disabled={!workspace?.orders?.some((order) => order.id === row.order_id)} onClick={() => {
              const order = workspace?.orders?.find((entry) => entry.id === row.order_id)
              if (order) onViewOrder?.(order)
            }}>View Job Order</button></td>
          </tr>)}
          {!(delayReport.delayed_steps || []).length && <tr><td colSpan="8">No delayed production steps match these filters.</td></tr>}</tbody>
        </table></div>
      </section>
    </>}

    {view === 'departments' && departmentHistory && <section className="surface-card accountability-section">
      <header className="accountability-section-header">
        <div><h2>Department responsibility history</h2><p>Recorded membership snapshots and the administrator’s reason for each change.</p></div>
        <button className="button button-small" type="button" onClick={exportDepartmentHistory}>Download CSV</button>
      </header>
      <div className="table-scroll"><table className="data-table">
        <thead><tr><th>Department</th><th>Previous members</th><th>New members</th><th>Effective</th><th>Reason</th><th>Administrator</th></tr></thead>
        <tbody>{departmentHistory.map((row) => <tr key={row.id}>
          <td>{row.department_name || departments.find((department) => department.id === row.department_id)?.name || 'Department'}</td>
          <td>{row.previous_staff_name}</td><td>{row.new_staff_name}</td>
          <td>{new Date(row.effective_at).toLocaleString()}</td><td>{row.reason}</td><td>{row.changed_by_name}</td>
        </tr>)}
        {!departmentHistory.length && <tr><td colSpan="6">No department responsibility changes in this date range.</td></tr>}</tbody>
      </table></div>
    </section>}
  </section>
}
