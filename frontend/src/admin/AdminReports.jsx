import { useMemo, useState } from 'react'
import { ORDER_STATUSES, formatDate, formatMoney } from '../secretary/data'
import AccountabilityReports from './OperationalAccountabilityReports'

const PAYMENT_STATUSES = ['Unpaid', 'Partial', 'Paid']
const ORDER_COLUMNS = [
  ['number', 'Job order no.'],
  ['createdAt', 'Created date'],
  ['customerName', 'Customer'],
  ['customerPhone', 'Customer phone'],
  ['customerEmail', 'Customer email'],
  ['customerAddress', 'Customer address'],
  ['service', 'Service / item'],
  ['description', 'Description / notes'],
  ['dueDate', 'Due date'],
  ['dueTime', 'Due time'],
  ['currentDepartment', 'Current department'],
  ['assignedDepartments', 'Department route'],
  ['assignedTo', 'Assigned staff'],
  ['status', 'Order status'],
  ['priority', 'Priority'],
  ['paymentStatus', 'Payment status'],
  ['paymentMethod', 'Payment method'],
  ['total', 'Order total'],
  ['deposit', 'Deposit paid'],
  ['balance', 'Balance due'],
  ['completedAt', 'Completed date'],
]
const USER_COLUMNS = [
  ['displayName', 'User'],
  ['email', 'Email'],
  ['role', 'Role'],
  ['departments', 'Departments'],
  ['isActive', 'Account status'],
  ['createdAt', 'Created date'],
]
const CLOSED_STATUSES = ['Completed', 'Cancelled']
const GROUP_OPTIONS = [
  ['', 'No grouping'],
  ['status', 'Order status'],
  ['paymentStatus', 'Payment status'],
  ['customerName', 'Customer'],
  ['service', 'Service / item'],
  ['assignedTo', 'Assigned staff'],
  ['priority', 'Priority'],
]

function defaultConfig(kind = 'orders') {
  return {
    title: kind === 'orders' ? 'Order Report' : 'User Accounts Report',
    dateBy: 'createdAt',
    fromDate: '',
    toDate: '',
    statuses: [],
    paymentStatuses: [],
    customer: '',
    item: '',
    staff: '',
    role: 'All',
    accountStatus: 'All',
    columns: (kind === 'orders' ? ORDER_COLUMNS : USER_COLUMNS).map(([key]) => key),
    groupBy: '',
    sortBy: 'dueDate',
    sortDirection: 'asc',
  }
}

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function dateRangeFor(kind) {
  const now = new Date()
  if (kind === 'today') {
    const date = localDate(now)
    return { fromDate: date, toDate: date }
  }
  if (kind === 'week') {
    const start = new Date(now)
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
    const end = new Date(start)
    end.setDate(end.getDate() + 6)
    return { fromDate: localDate(start), toDate: localDate(end) }
  }
  return {
    fromDate: localDate(new Date(now.getFullYear(), now.getMonth(), 1)),
    toDate: localDate(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  }
}

function safeCsvCell(value) {
  let text = String(value ?? '')
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

function makeCsv(filename, rows) {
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

function displayDate(value) {
  if (!value) return '—'
  return formatDate(String(value).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function AdminReports({ accounts, workspace, onViewOrder }) {
  const [kind, setKind] = useState('orders')
  const [reportView, setReportView] = useState('custom')
  const [config, setConfig] = useState(() => defaultConfig())
  const [generated, setGenerated] = useState(null)
  const [generationError, setGenerationError] = useState('')

  const staffById = useMemo(() => new Map(
    accounts.filter((account) => account.role === 'staff').map((account) => [account.id, account.displayName || account.email]),
  ), [accounts])
  const customers = useMemo(() => [...new Set(workspace.orders.map((order) => order.customerName).filter(Boolean))].sort(), [workspace.orders])
  const services = useMemo(() => [...new Set(workspace.orders.flatMap((order) => (
    Array.isArray(order.lineItems) && order.lineItems.length
      ? order.lineItems.map((item) => item.item).filter(Boolean)
      : order.service ? [order.service] : []
  )))].sort(), [workspace.orders])
  const staffOptions = useMemo(() => {
    const options = new Map(accounts.filter((account) => account.role === 'staff').map((account) => [account.id, account.displayName || account.email]))
    workspace.orders.forEach((order) => {
      if (order.assignedTo && !options.has(order.assignedTo)) options.set(order.assignedTo, order.assignedTo)
    })
    return [...options.entries()]
  }, [accounts, workspace.orders])

  function update(field, value) {
    setConfig((current) => ({ ...current, [field]: value }))
    setGenerated(null)
  }

  function updateSelected(field, value, checked) {
    setConfig((current) => ({
      ...current,
      [field]: checked ? [...new Set([...current[field], value])] : current[field].filter((entry) => entry !== value),
    }))
    setGenerated(null)
  }

  function changeKind(nextKind) {
    setKind(nextKind)
    setConfig(defaultConfig(nextKind))
    setGenerated(null)
    setGenerationError('')
  }

  function valueFor(row, key) {
    if (key === 'role') return row.role
    if (key === 'departments' || key === 'assignedDepartments') return (row[key] || []).join(', ')
    if (key === 'assignedTo') return staffById.get(row.assignedTo) || 'Unassigned'
    if (key === 'isActive') return row.isActive ? 'Active' : 'Inactive'
    if (key === 'balance') return formatMoney(Math.max(0, Number(row.total || 0) - Number(row.deposit || 0)))
    if (['total', 'deposit'].includes(key)) return formatMoney(Number(row[key] || 0))
    if (['createdAt', 'dueDate', 'completedAt'].includes(key)) return displayDate(row[key])
    return row[key] ?? ''
  }

  function filteredUsers(reportConfig) {
    return accounts.filter((account) => {
      const date = String(account.createdAt || '').slice(0, 10)
      return (!reportConfig.fromDate || date >= reportConfig.fromDate)
        && (!reportConfig.toDate || date <= reportConfig.toDate)
        && (reportConfig.role === 'All' || account.role === reportConfig.role.toLowerCase())
        && (reportConfig.accountStatus === 'All'
          || (reportConfig.accountStatus === 'Active' ? account.isActive : !account.isActive))
    }).sort((left, right) => String(left.displayName || left.email).localeCompare(String(right.displayName || right.email)))
  }

  function buildOrderReport(reportConfig) {
    const filtered = workspace.orders.filter((order) => {
      if (order.isDraft) return false
      const date = String(order[reportConfig.dateBy] || '').slice(0, 10)
      const orderItems = Array.isArray(order.lineItems) && order.lineItems.length
        ? order.lineItems.map((item) => item.item)
        : [order.service]
      return (!reportConfig.fromDate || date >= reportConfig.fromDate)
        && (!reportConfig.toDate || date <= reportConfig.toDate)
        && (!reportConfig.statuses.length || reportConfig.statuses.includes(order.status))
        && (!reportConfig.paymentStatuses.length || reportConfig.paymentStatuses.includes(order.paymentStatus))
        && (!reportConfig.customer || order.customerName === reportConfig.customer)
        && (!reportConfig.item || orderItems.includes(reportConfig.item))
        && (!reportConfig.staff || order.assignedTo === reportConfig.staff)
    })
    const sortValue = (order, key) => {
      if (key === 'balance') return Math.max(0, Number(order.total || 0) - Number(order.deposit || 0))
      if (key === 'assignedTo') return staffById.get(order.assignedTo) || ''
      return order[key] ?? ''
    }
    filtered.sort((left, right) => {
      const leftValue = sortValue(left, reportConfig.sortBy)
      const rightValue = sortValue(right, reportConfig.sortBy)
      const comparison = typeof leftValue === 'number' && typeof rightValue === 'number'
        ? leftValue - rightValue
        : String(leftValue).localeCompare(String(rightValue), undefined, { numeric: true, sensitivity: 'base' })
      return reportConfig.sortDirection === 'desc' ? -comparison : comparison
    })

    const groups = reportConfig.groupBy
      ? [...filtered.reduce((map, order) => {
        const keyValue = reportConfig.groupBy === 'assignedTo'
          ? staffById.get(order.assignedTo) || 'Unassigned'
          : String(order[reportConfig.groupBy] || 'Unspecified')
        map.set(keyValue, [...(map.get(keyValue) || []), order])
        return map
      }, new Map()).entries()]
        .sort(([left], [right]) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }))
        .map(([label, orders]) => ({ label, orders }))
      : (filtered.length ? [{ label: '', orders: filtered }] : [])
    return {
      groups,
      orders: filtered,
      total: filtered.reduce((sum, order) => sum + Number(order.total || 0), 0),
      collected: filtered.reduce((sum, order) => sum + Number(order.deposit || 0), 0),
      balance: filtered.reduce((sum, order) => sum + Math.max(0, Number(order.total || 0) - Number(order.deposit || 0)), 0),
    }
  }

  const liveOrders = useMemo(() => buildOrderReport(config), [workspace.orders, config, staffById])
  const liveUsers = useMemo(() => filteredUsers(config), [accounts, config])
  const generatedResult = useMemo(() => {
    if (!generated) return null
    return generated.kind === 'orders'
      ? buildOrderReport(generated.config)
      : { users: filteredUsers(generated.config) }
  }, [generated, workspace.orders, accounts, staffById])

  const orderPresets = [
    { title: 'Unpaid & Partial Balances', description: 'Outstanding payments, highest balance first.', overrides: { title: 'Unpaid & Partial Balances', paymentStatuses: ['Unpaid', 'Partial'], sortBy: 'balance', sortDirection: 'desc' } },
    { title: 'Due This Week', description: 'Open orders due Monday through Sunday.', overrides: { title: 'Due This Week', dateBy: 'dueDate', ...dateRangeFor('week'), statuses: ORDER_STATUSES.filter((status) => !CLOSED_STATUSES.includes(status)) } },
    { title: 'Monthly Completed Orders', description: 'Orders completed this month.', overrides: { title: 'Monthly Completed Orders', dateBy: 'completedAt', ...dateRangeFor('month'), statuses: ['Completed'] } },
    { title: 'Staff Workload', description: 'Open work grouped by assigned staff.', overrides: { title: 'Staff Workload', statuses: ORDER_STATUSES.filter((status) => !CLOSED_STATUSES.includes(status)), groupBy: 'assignedTo' } },
  ]

  function applyPreset(overrides) {
    const next = { ...defaultConfig('orders'), ...overrides }
    setKind('orders')
    setConfig(next)
    setGenerated({ kind: 'orders', config: next })
    setGenerationError('')
  }

  function generateReport(event) {
    event.preventDefault()
    if (config.fromDate && config.toDate && config.fromDate > config.toDate) {
      setGenerated(null)
      setGenerationError('The start date must be on or before the end date.')
      return
    }
    if (!config.columns.length) {
      setGenerated(null)
      setGenerationError('Choose at least one report column.')
      return
    }
    setGenerationError('')
    setGenerated({ kind, config: { ...config, columns: [...config.columns], statuses: [...config.statuses], paymentStatuses: [...config.paymentStatuses] } })
  }

  function reset() {
    setConfig(defaultConfig(kind))
    setGenerated(null)
    setGenerationError('')
  }

  function exportReport() {
    if (!generated || !generatedResult) return
    const columns = (generated.kind === 'orders' ? ORDER_COLUMNS : USER_COLUMNS)
      .filter(([key]) => generated.config.columns.includes(key))
    const rows = [[...(generated.kind === 'orders' && generated.config.groupBy ? ['Group'] : []), ...columns.map(([, label]) => label)]]
    if (generated.kind === 'orders') {
      for (const group of generatedResult.groups) {
        for (const order of group.orders) {
          rows.push([
            ...(generated.config.groupBy ? [group.label] : []),
            ...columns.map(([key]) => valueFor(order, key)),
          ])
        }
      }
    } else {
      for (const user of generatedResult.users) rows.push(columns.map(([key]) => valueFor(user, key)))
    }
    const filename = generated.config.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report'
    makeCsv(`${filename}.csv`, rows)
  }

  const outputOrders = generatedResult?.orders || { orders: [], groups: [], total: 0, collected: 0, balance: 0 }
  const outputUsers = generatedResult?.users || []
  const reportColumns = (kind === 'orders' ? ORDER_COLUMNS : USER_COLUMNS)
  const generatedColumns = generated
    ? (generated.kind === 'orders' ? ORDER_COLUMNS : USER_COLUMNS).filter(([key]) => generated.config.columns.includes(key))
    : []
  const matchCount = kind === 'orders' ? liveOrders.orders.length : liveUsers.length
  const orderDateShortcuts = [
    ['Today', dateRangeFor('today')],
    ['This Week', dateRangeFor('week')],
    ['This Month', dateRangeFor('month')],
  ]

  const reportModeSwitch = <nav className="report-mode-switch" aria-label="Report type">
    <button className={reportView === 'custom' ? 'is-selected' : ''} type="button" aria-pressed={reportView === 'custom'} onClick={() => setReportView('custom')}>Custom workspace reports</button>
    <button className={reportView === 'accountability' ? 'is-selected' : ''} type="button" aria-pressed={reportView === 'accountability'} onClick={() => setReportView('accountability')}>Operational accountability</button>
  </nav>

  if (reportView === 'accountability') {
    return <div className="content-page reports-page admin-reports-page">
      {reportModeSwitch}
      <AccountabilityReports accounts={accounts} workspace={workspace} onViewOrder={onViewOrder} />
    </div>
  }

  return (
    <div className="content-page reports-page admin-reports-page">
      {reportModeSwitch}
      {kind === 'orders' && (
        <section className="report-presets" aria-labelledby="admin-report-presets-title">
          <div className="report-section-heading">
            <div><p className="eyebrow">QUICK START</p><h2 id="admin-report-presets-title">One-click reports</h2></div>
            <span>Click a preset to generate it, then adjust the settings below if needed.</span>
          </div>
          <div className="report-preset-grid">{orderPresets.map((preset) => (
            <button className="report-preset-card" type="button" key={preset.title} onClick={() => applyPreset(preset.overrides)}>
              <strong>{preset.title}</strong><small>{preset.description}</small><span>Generate report <b aria-hidden="true">→</b></span>
            </button>
          ))}</div>
        </section>
      )}

      <form className="surface-card report-builder" onSubmit={generateReport}>
        <div className="report-builder-heading">
          <div><p className="eyebrow">CUSTOM REPORT</p><h2>Report settings</h2><p>Choose the data, filters, and layout for your report.</p></div>
          <div className="admin-report-heading-fields">
            <label className="field">Report type<select value={kind} onChange={(event) => changeKind(event.target.value)}><option value="orders">All job orders</option><option value="users">User accounts</option></select></label>
            <label className="field report-title-field">Report title<input value={config.title} onChange={(event) => update('title', event.target.value)} maxLength="80" /></label>
          </div>
        </div>

        <div className="report-controls-grid">
          <fieldset className="report-control-group">
            <legend>Date range</legend>
            <div className="report-control-fields">
              {kind === 'orders' && <label className="field">Date to filter<select value={config.dateBy} onChange={(event) => update('dateBy', event.target.value)}><option value="createdAt">Created date</option><option value="dueDate">Due date</option><option value="completedAt">Completed date</option></select></label>}
              <label className="field">From<input type="date" value={config.fromDate} onChange={(event) => update('fromDate', event.target.value)} /></label>
              <label className="field">To<input type="date" value={config.toDate} onChange={(event) => update('toDate', event.target.value)} /></label>
            </div>
            {kind === 'orders' && <div className="report-date-shortcuts">{orderDateShortcuts.map(([label, range]) => <button className={`button button-small ${config.fromDate === range.fromDate && config.toDate === range.toDate ? 'is-selected' : ''}`} type="button" key={label} onClick={() => { setConfig((current) => ({ ...current, ...range })); setGenerated(null) }}>{label}</button>)}</div>}
          </fieldset>

          {kind === 'orders' ? (
            <fieldset className="report-control-group">
              <legend>Order filters</legend>
              <div className="report-control-fields">
                <label className="field">Customer<select value={config.customer} onChange={(event) => update('customer', event.target.value)}><option value="">All customers</option>{customers.map((customer) => <option key={customer}>{customer}</option>)}</select></label>
                <label className="field">Service / item<select value={config.item} onChange={(event) => update('item', event.target.value)}><option value="">All services</option>{services.map((service) => <option key={service}>{service}</option>)}</select></label>
                <label className="field">Assigned staff<select value={config.staff} onChange={(event) => update('staff', event.target.value)}><option value="">All staff</option>{staffOptions.map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label>
              </div>
            </fieldset>
          ) : (
            <fieldset className="report-control-group">
              <legend>User filters</legend>
              <div className="report-control-fields">
                <label className="field">Role<select value={config.role} onChange={(event) => update('role', event.target.value)}><option>All</option><option>Admin</option><option>Secretary</option><option>Staff</option></select></label>
                <label className="field">Account status<select value={config.accountStatus} onChange={(event) => update('accountStatus', event.target.value)}><option>All</option><option>Active</option><option>Inactive</option></select></label>
              </div>
            </fieldset>
          )}

          {kind === 'orders' && (
            <>
              <fieldset className="report-control-group">
                <legend>Order status</legend>
                <div className="report-check-toolbar"><p className="report-control-hint">Choose specific statuses or leave on all.</p><div><button className={`button button-small ${config.statuses.length ? '' : 'is-selected'}`} type="button" onClick={() => update('statuses', [])}>All (default)</button><button className="button button-small" type="button" onClick={() => update('statuses', [...ORDER_STATUSES])}>Select all</button></div></div>
                <div className="report-check-grid">{ORDER_STATUSES.map((status) => <label className="report-check" key={status}><input type="checkbox" checked={config.statuses.includes(status)} onChange={(event) => updateSelected('statuses', status, event.target.checked)} /><span>{status}</span></label>)}</div>
              </fieldset>
              <fieldset className="report-control-group">
                <legend>Payment status</legend>
                <div className="report-check-toolbar"><p className="report-control-hint">Choose specific payments or leave on all.</p><div><button className={`button button-small ${config.paymentStatuses.length ? '' : 'is-selected'}`} type="button" onClick={() => update('paymentStatuses', [])}>All (default)</button><button className="button button-small" type="button" onClick={() => update('paymentStatuses', [...PAYMENT_STATUSES])}>Select all</button></div></div>
                <div className="report-check-grid report-payment-check-grid">{PAYMENT_STATUSES.map((status) => <label className="report-check" key={status}><input type="checkbox" checked={config.paymentStatuses.includes(status)} onChange={(event) => updateSelected('paymentStatuses', status, event.target.checked)} /><span>{status}</span></label>)}</div>
              </fieldset>
            </>
          )}

        </div>

        <details className="report-advanced">
          <summary><span>Customize columns & sorting</span><small>Advanced options</small></summary>
          <div className="report-advanced-grid">
            <fieldset className="report-control-group report-column-group">
              <legend>Report columns</legend>
              <div className="report-column-actions"><span>Choose the fields shown in the preview and CSV.</span><div><button className="button button-small" type="button" onClick={() => update('columns', reportColumns.map(([key]) => key))}>Select all</button><button className="button button-small" type="button" onClick={() => update('columns', [])}>Clear</button></div></div>
              <div className="report-column-grid">{reportColumns.map(([key, label]) => <label className="report-check" key={key}><input type="checkbox" checked={config.columns.includes(key)} onChange={(event) => updateSelected('columns', key, event.target.checked)} /><span>{label}</span></label>)}</div>
            </fieldset>
            {kind === 'orders' && <fieldset className="report-control-group">
              <legend>Grouping & sorting</legend>
              <div className="report-control-fields">
                <label className="field">Group by<select value={config.groupBy} onChange={(event) => update('groupBy', event.target.value)}>{GROUP_OPTIONS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
                <label className="field">Sort by<select value={config.sortBy} onChange={(event) => update('sortBy', event.target.value)}>{ORDER_COLUMNS.map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
                <label className="field">Order<select value={config.sortDirection} onChange={(event) => update('sortDirection', event.target.value)}><option value="asc">Ascending</option><option value="desc">Descending</option></select></label>
              </div>
            </fieldset>}
          </div>
        </details>

        {generationError && <p className="report-generation-error" role="alert">{generationError}</p>}
        <div className="report-builder-footer">
          <p>Matching {kind === 'orders' ? 'orders' : 'accounts'}: <strong>{matchCount}</strong>{kind === 'orders' && <> ({formatMoney(liveOrders.total)} total)</>}</p>
          <div className="report-builder-actions"><button className="button button-primary" type="submit">Generate report</button><button className="button" type="button" onClick={reset}>Reset options</button></div>
        </div>
      </form>

      {generated && generatedResult && (
        <section className="surface-card report-output">
          <header className="report-output-header">
            <div><p className="eyebrow">REPORT PREVIEW</p><h2>{generated.config.title || 'Custom report'}</h2><p>{generated.kind === 'orders' ? `${outputOrders.orders.length} orders · ${generated.config.dateBy === 'createdAt' ? 'Created date' : generated.config.dateBy === 'completedAt' ? 'Completed date' : 'Due date'}` : `${outputUsers.length} user accounts`}{generated.config.fromDate ? ` from ${displayDate(generated.config.fromDate)}` : ''}{generated.config.toDate ? ` to ${displayDate(generated.config.toDate)}` : ''}</p></div>
            <div className="report-output-actions"><button className="button button-small" type="button" onClick={exportReport}>Download CSV</button><button className="button button-small button-primary" type="button" onClick={() => window.print()}>Print / Save as PDF</button></div>
          </header>
          {generated.kind === 'orders' && <div className="report-summary-grid"><div><span>Orders</span><strong>{outputOrders.orders.length}</strong></div><div><span>Order value</span><strong>{formatMoney(outputOrders.total)}</strong></div><div><span>Collected</span><strong>{formatMoney(outputOrders.collected)}</strong></div><div><span>Open balance</span><strong>{formatMoney(outputOrders.balance)}</strong></div></div>}
          <div className="table-scroll report-preview-scroll"><table className="data-table report-preview-table">
            <thead><tr>{generatedColumns.map(([key, label]) => <th key={key}>{label}</th>)}</tr></thead>
            {generated.kind === 'orders'
              ? outputOrders.groups.map((group, index) => <tbody key={generated.config.groupBy ? group.label : `all-${index}`}>{generated.config.groupBy && <tr className="report-group-row"><th colSpan={generatedColumns.length}>{group.label}<small>{group.orders.length} orders</small></th></tr>}{group.orders.map((order) => <tr key={order.id}>{generatedColumns.map(([key]) => <td key={key}>{valueFor(order, key)}</td>)}</tr>)}</tbody>)
              : <tbody>{outputUsers.map((user) => <tr key={user.id}>{generatedColumns.map(([key]) => <td key={key}>{valueFor(user, key)}</td>)}</tr>)}</tbody>}
            {!(generated.kind === 'orders' ? outputOrders.orders.length : outputUsers.length) && <tbody><tr><td colSpan={generatedColumns.length}><div className="admin-empty">No records match these settings.</div></td></tr></tbody>}
          </table></div>
        </section>
      )}
    </div>
  )
}
