import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ORDER_STATUSES, compareOrders, formatDate, formatMoney, isOverdue, nextOrderNumber, todayISO } from '../secretary/data'
import { saveCloudWorkspace } from '../secretary/supabaseStore'
import { OrderModal as SecretaryOrderModal } from '../secretary/Dashboard'
import useDashboardWorkspace from '../shared/useDashboardWorkspace'
import AdminReports from './AdminReports'
import DashboardAnalytics, { Skeleton, StatusBadge } from '../shared/DashboardAnalytics'
import DateRangePicker from '../shared/DateRangePicker'
import OrderActionMenu from '../shared/OrderActionMenu'
import DepartmentWorkloadDashboard from './DepartmentWorkloadDashboard'

const EMPTY_WORKSPACE = { orders: [], customers: [], activity: [], settings: {} }
function makeId() {
  return globalThis.crypto?.randomUUID?.() || `record-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function activityEntry(message) {
  return { id: makeId(), message, date: todayISO() }
}

function dateValue(value) {
  if (!value) return '—'
  return formatDate(String(value).slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' })
}

function safeWorkspace(value) {
  return {
    ...EMPTY_WORKSPACE,
    ...(value || {}),
    orders: Array.isArray(value?.orders) ? value.orders : [],
    customers: Array.isArray(value?.customers) ? value.customers : [],
    activity: Array.isArray(value?.activity) ? value.activity : [],
  }
}

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function customerOrdersFor(workspace, customer) {
  const customerName = String(customer.name || '').trim().toLowerCase()
  return workspace.orders.filter((order) => !order.isDraft && (
    order.customerId === customer.id
    || (!order.customerId && customerName && String(order.customerName || '').trim().toLowerCase() === customerName)
  ))
}

function customerStatusFor(orders) {
  if (!orders.length) return 'Pending'
  return orders.some((order) => !['Completed', 'Cancelled'].includes(order.status)) ? 'Active' : 'Done'
}

function AdminCustomersPage({ workspace, onEditCustomer, onViewOrder }) {
  const [customerFilter, setCustomerFilter] = useState('All')
  const [selectedCustomerId, setSelectedCustomerId] = useState('')
  const selectedCustomer = workspace.customers.find((customer) => customer.id === selectedCustomerId)

  if (selectedCustomer) {
    const orders = customerOrdersFor(workspace, selectedCustomer)
    return <AdminCustomerDetail
      key={selectedCustomer.id}
      customer={selectedCustomer}
      orders={orders}
      status={customerStatusFor(orders)}
      onBack={() => setSelectedCustomerId('')}
      onEdit={() => onEditCustomer(selectedCustomer)}
      onViewOrder={onViewOrder}
    />
  }

  const totals = ['All', 'Active', 'Pending', 'Done'].map((status) => [
    status,
    status === 'All' ? workspace.customers.length : workspace.customers.filter((customer) => customerStatusFor(customerOrdersFor(workspace, customer)) === status).length,
  ])
  const visibleCustomers = workspace.customers
    .filter((customer) => customerFilter === 'All' || customerStatusFor(customerOrdersFor(workspace, customer)) === customerFilter)
    .sort((left, right) => String(left.name || '').localeCompare(String(right.name || '')))

  return <div className="content-page admin-customer-page">
    <header className="page-header">
      <div><p className="eyebrow">RELATIONSHIPS</p><h1>Customers</h1><p className="muted">Manage customer contacts and their job-order status.</p></div>
      <span className="count-chip">{workspace.customers.length} customers</span>
    </header>
    <div className="customer-filter-bar" role="tablist" aria-label="Customer status filters">{totals.map(([status, total]) => <button key={status} className={customerFilter === status ? 'is-active' : ''} type="button" role="tab" aria-selected={customerFilter === status} onClick={() => setCustomerFilter(status)}>{status}<b>{total}</b></button>)}</div>
    <div className={`customer-grid ${visibleCustomers.length ? '' : 'customer-grid-empty'}`}>
      {visibleCustomers.map((customer) => {
        const orders = customerOrdersFor(workspace, customer)
        const status = customerStatusFor(orders)
        const initials = String(customer.name || '?').trim().split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()
        const total = orders.reduce((sum, order) => sum + Number(order.total || 0), 0)
        return <article className="surface-card customer-card" key={customer.id}>
          <div className="customer-card-header"><span className="avatar">{initials}</span><span className={`customer-status customer-status-${status.toLowerCase()}`}>{status}</span></div>
          <h3>{customer.name || 'Unnamed customer'}</h3>
          <p>{customer.email || '—'}</p><p>{customer.phone || '—'}</p><small>{customer.address || '—'}</small>
          <div className="customer-card-foot"><span>{orders.length} {orders.length === 1 ? 'order' : 'orders'}</span><b>{formatMoney(total)}</b></div>
          <button className="button button-small customer-card-open" type="button" onClick={() => setSelectedCustomerId(customer.id)}>View customer</button>
        </article>
      })}
      {!visibleCustomers.length && <div className="admin-empty"><strong>No {customerFilter.toLowerCase()} customers</strong><span>Try another customer status.</span></div>}
    </div>
  </div>
}

function AdminCustomerDetail({ customer, orders, status, onBack, onEdit, onViewOrder }) {
  const idPrefix = useId()
  const [activeTab, setActiveTab] = useState('info')
  const [showMoreInfo, setShowMoreInfo] = useState(false)
  const [archiveFilter, setArchiveFilter] = useState('all')
  const activeOrders = orders.filter((order) => !['Completed', 'Cancelled'].includes(order.status))
    .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')))
  const archivedOrders = orders.filter((order) => ['Completed', 'Cancelled'].includes(order.status))
    .filter((order) => archiveFilter === 'all'
      || (archiveFilter === 'done' && order.status === 'Completed')
      || (archiveFilter === 'cancelled' && order.status === 'Cancelled'))
    .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')))
  const displayedOrders = activeTab === 'active' ? activeOrders : archivedOrders
  const archiveCounts = {
    all: orders.filter((order) => ['Completed', 'Cancelled'].includes(order.status)).length,
    done: orders.filter((order) => order.status === 'Completed').length,
    cancelled: orders.filter((order) => order.status === 'Cancelled').length,
  }
  const tabs = [
    { key: 'info', label: 'Info' },
    { key: 'active', label: 'Active Orders', count: activeOrders.length },
    { key: 'archive', label: 'Archive', count: archiveCounts.all },
  ]
  const address = customer.address || ''
  const city = customer.city || address.split(',').filter(Boolean).pop()?.trim() || ''
  const since = customer.customerSince || customer.createdAt || customer.since
  const notes = Array.isArray(customer.notes)
    ? customer.notes.map((note) => typeof note === 'string' ? note : note?.text).filter(Boolean).join('\n')
    : customer.notes
  const today = todayISO()

  function orderStatus(order) {
    const overdue = order.dueDate && order.dueDate < today && !['Completed', 'Cancelled'].includes(order.status)
    const label = overdue ? 'Overdue' : order.status === 'Completed' ? 'Finished' : order.status || 'New'
    return <StatusBadge status={overdue ? 'Overdue' : order.status || 'New'} label={label} />
  }

  return <div className="content-page customer-detail-page admin-customer-detail">
    <header className="page-header">
      <div><p className="eyebrow">CUSTOMER RECORD</p><h1>{customer.name || 'Unnamed customer'}</h1><p className="muted">Customer information and job-order history.</p></div>
      <button className="button customer-back-button" type="button" onClick={onBack}>← Back to customers</button>
    </header>
    <div className="customer-detail-tabs" role="tablist" aria-label={`${customer.name || 'Customer'} details`}>
      {tabs.map((tab) => <button key={tab.key} id={`${idPrefix}-${tab.key}-tab`} className={activeTab === tab.key ? 'is-active' : ''} type="button" role="tab" aria-selected={activeTab === tab.key} aria-controls={`${idPrefix}-${tab.key === 'info' ? 'info' : 'orders'}-panel`} onClick={() => { setActiveTab(tab.key); if (tab.key === 'archive') setArchiveFilter('all') }}>{tab.label}{tab.count !== undefined && <b>{tab.count}</b>}</button>)}
    </div>

    <section className="surface-card customer-info-panel" id={`${idPrefix}-info-panel`} role="tabpanel" aria-labelledby={`${idPrefix}-info-tab`} hidden={activeTab !== 'info'}>
      <header className="customer-section-heading"><div><p className="eyebrow">CUSTOMER PROFILE</p><h2>Information</h2></div><button className="button button-small" type="button" onClick={onEdit}>Edit customer</button></header>
      <dl className="customer-info-grid">
        <div><dt>Status</dt><dd><span className={`customer-status customer-status-${status.toLowerCase()}`}>{status}</span></dd></div>
        <div><dt>Email</dt><dd>{customer.email ? <a href={`mailto:${customer.email}`}>{customer.email}</a> : '—'}</dd></div>
        <div><dt>Phone</dt><dd>{customer.phone ? <a href={`tel:${String(customer.phone).replace(/[^\d+]/g, '')}`}>{customer.phone}</a> : '—'}</dd></div>
        <div><dt>City</dt><dd>{city || '—'}</dd></div>
      </dl>
      <button className="button customer-info-toggle" type="button" aria-expanded={showMoreInfo} aria-controls={`${idPrefix}-more-info`} onClick={() => setShowMoreInfo((expanded) => !expanded)}><span>{showMoreInfo ? 'Show less' : 'Show more details'}</span><b aria-hidden="true">{showMoreInfo ? '−' : '+'}</b></button>
      <div id={`${idPrefix}-more-info`} className="customer-info-more" hidden={!showMoreInfo}>
        <div><h3>Full address</h3><p>{address || '—'}</p></div>
        <div><h3>Notes</h3><p className="customer-note-value">{notes || '—'}</p></div>
        <div><h3>Customer since</h3><p>{since ? formatDate(String(since).slice(0, 10), { month: 'long', day: 'numeric', year: 'numeric' }) : '—'}</p></div>
      </div>
    </section>

    <section className="surface-card customer-orders-panel" id={`${idPrefix}-orders-panel`} role="tabpanel" aria-labelledby={`${idPrefix}-${activeTab}-tab`} hidden={activeTab === 'info'}>
      <header className="customer-section-heading customer-orders-heading"><div><p className="eyebrow">ORDER HISTORY</p><h2>{activeTab === 'active' ? 'Active orders' : 'Archived orders'}</h2></div><span>{activeTab === 'active' ? `${activeOrders.length} active` : `${archiveCounts[archiveFilter]} archived`}</span></header>
      {activeTab === 'archive' && <div className="customer-archive-filters" role="group" aria-label="Filter archived orders">{[['all', 'All'], ['done', 'Done'], ['cancelled', 'Cancelled']].map(([filter, label]) => <button key={filter} type="button" className={archiveFilter === filter ? 'is-active' : ''} aria-pressed={archiveFilter === filter} onClick={() => setArchiveFilter(filter)}>{label}<b>{archiveCounts[filter]}</b></button>)}</div>}
      {displayedOrders.length ? <div className="customer-order-list">{displayedOrders.map((order) => <article className="customer-order-row" key={order.id}>
        <div className="customer-order-summary">
          <div className="customer-order-identity"><strong className="customer-order-number">{order.number || '—'}</strong><span>{dateValue(order.createdAt)}</span></div>
          {orderStatus(order)}
          <strong className="customer-order-total">{formatMoney(Number(order.total || 0))}</strong>
          <button className="button button-small" type="button" onClick={() => onViewOrder(order)}>View details</button>
        </div>
      </article>)}</div> : <div className="empty-state"><span className="empty-icon">⌕</span><strong>{activeTab === 'active' ? 'No active orders' : 'No archived orders yet'}</strong></div>}
      <div className="customer-order-list-footer"><p>Showing {displayedOrders.length} of {displayedOrders.length} orders</p></div>
      {activeTab === 'active' && <div className="customer-active-subtotal"><span>Subtotal (all active orders)</span><strong>{formatMoney(activeOrders.reduce((sum, order) => sum + Number(order.total || 0), 0))}</strong></div>}
    </section>
  </div>
}

function OverviewIcon({ name }) {
  const paths = {
    orders: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h4" /></>,
    attention: <><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 17h.01" /></>,
    customers: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-2a6 6 0 0 1 12 0v2H3ZM17 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 5v1h-3" /></>,
    team: <><circle cx="8" cy="8" r="3" /><circle cx="17" cy="9" r="2" /><path d="M2 20v-2a6 6 0 0 1 12 0v2H2ZM17 15a4 4 0 0 1 5 4v1h-5" /></>,
  }
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

function AdminOverview({ workspace, accounts, loading = false, error = '' }) {
  const orders = workspace.orders.filter((order) => !order.isDraft)
  const openOrders = orders.filter((order) => !['Completed', 'Cancelled'].includes(order.status))
  const overdueOrders = openOrders.filter((order) => order.dueDate && order.dueDate < todayISO()).length
  const activeStaff = accounts.filter((account) => account.role === 'staff' && account.isActive).length
  const metrics = [
    ['orders', 'Job orders', orders.length, `${openOrders.length} open orders`],
    ['attention', 'Needs attention', overdueOrders, 'Overdue job orders'],
    ['customers', 'Customers', workspace.customers.length, 'Customer records'],
    ['team', 'Team', <>{activeStaff}<span> / {accounts.length}</span></>, 'Active staff / total accounts'],
  ]
  return <section className="admin-metrics" aria-label="System overview">{metrics.map(([icon, label, value, note]) => <article key={icon}><span className="admin-metric-icon"><OverviewIcon name={icon} /></span><span>{label}</span>{loading ? <Skeleton /> : <><strong>{error ? '—' : value}</strong><small>{error ? 'Unable to load summary' : note}</small></>}</article>)}</section>
}

function AdminDashboard({ workspace, accounts, onNavigate, onStatus }) {
  const orders = workspace.orders.filter((order) => !order.isDraft)
  const recentOrders = [...orders].sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || ''))).slice(0, 5)

  return (
    <div className="dashboard-page-balanced admin-dashboard">
      <AdminOverview workspace={workspace} accounts={accounts} />
      <DashboardAnalytics orders={orders} onStatus={onStatus} />

      <section className="admin-dashboard-bottom">
        <section className="admin-panel admin-dashboard-orders">
          <div className="admin-section-heading"><div><p className="admin-eyebrow">RECORDS</p><h2>Recent job orders</h2></div><button type="button" className="admin-text-button" onClick={() => onNavigate('Job Orders')}>View all →</button></div>
          <div className="admin-table-wrap"><table className="admin-table">
            <thead><tr><th>Job order</th><th>Customer</th><th>Due date</th><th>Status</th></tr></thead>
            <tbody>{recentOrders.map((order) => <tr key={order.id}><td><strong>{order.number || '—'}</strong><small>{dateValue(order.createdAt)}</small></td><td>{order.customerName || '—'}</td><td>{dateValue(order.dueDate)}</td><td><StatusBadge status={order.status || 'New'} /></td></tr>)}
              {!recentOrders.length && <tr><td colSpan="4"><div className="admin-empty">No job orders yet.</div></td></tr>}
            </tbody>
          </table></div>
        </section>
        <section className="admin-panel admin-dashboard-activity">
          <div className="admin-section-heading"><div><p className="admin-eyebrow">AUDIT TRAIL</p><h2>Recent activity</h2></div></div>
          <div className="activity-feed">{workspace.activity.slice(0, 6).map((event) => <div className="activity-item" key={event.id}><span className="activity-marker" /><p>{event.message}<small>{dateValue(event.date)}</small></p></div>)}
            {!workspace.activity.length && <div className="admin-empty">No recent activity to show.</div>}
          </div>
        </section>
      </section>
    </div>
  )
}

export default function AdminRecords({ page, accounts, onNotice, onNavigate, onWorkspaceChange }) {
  const { workspace, setWorkspace, loading, loadError } = useDashboardWorkspace(EMPTY_WORKSPACE, safeWorkspace)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [orderStatus, setOrderStatus] = useState('All statuses')
  const [paymentFilter, setPaymentFilter] = useState('All payments')
  const [staffFilter, setStaffFilter] = useState('All staff')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [sortBy, setSortBy] = useState('dueDate')
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false)
  const [draftFilters, setDraftFilters] = useState({
    orderStatus: 'All statuses', paymentFilter: 'All payments', staffFilter: 'All staff', fromDate: '', toDate: '', sortBy: 'dueDate',
  })
  const [ordersPage, setOrdersPage] = useState(1)
  const [selectedOrderIds, setSelectedOrderIds] = useState([])
  const [recordModal, setRecordModal] = useState('')
  const [recordForm, setRecordForm] = useState({})
  const [formErrors, setFormErrors] = useState({})
  const [viewOrder, setViewOrder] = useState(null)
  const filterMenuRef = useRef(null)

  useEffect(() => {
    if (!loading && !loadError) onWorkspaceChange?.(workspace)
  }, [loadError, loading, onWorkspaceChange, workspace])

  useEffect(() => {
    if (!isFilterMenuOpen) return undefined
    const closeMenu = (event) => {
      if (event.type === 'keydown' && event.key === 'Escape') setIsFilterMenuOpen(false)
      if (event.type === 'pointerdown' && !filterMenuRef.current?.contains(event.target)) setIsFilterMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeMenu)
    document.addEventListener('keydown', closeMenu)
    return () => {
      document.removeEventListener('pointerdown', closeMenu)
      document.removeEventListener('keydown', closeMenu)
    }
  }, [isFilterMenuOpen])

  const openFilterMenu = () => {
    setDraftFilters({ orderStatus, paymentFilter, staffFilter, fromDate, toDate, sortBy })
    setIsFilterMenuOpen(true)
  }

  const applyFilters = () => {
    setOrderStatus(draftFilters.orderStatus)
    setPaymentFilter(draftFilters.paymentFilter)
    setStaffFilter(draftFilters.staffFilter)
    setFromDate(draftFilters.fromDate)
    setToDate(draftFilters.toDate)
    setSortBy(draftFilters.sortBy)
    setOrdersPage(1)
    setIsFilterMenuOpen(false)
  }

  const resetFilters = () => {
    const clearedFilters = { orderStatus: 'All statuses', paymentFilter: 'All payments', staffFilter: 'All staff', fromDate: '', toDate: '', sortBy: 'dueDate' }
    setDraftFilters(clearedFilters)
    setOrderStatus(clearedFilters.orderStatus)
    setPaymentFilter(clearedFilters.paymentFilter)
    setStaffFilter(clearedFilters.staffFilter)
    setFromDate(clearedFilters.fromDate)
    setToDate(clearedFilters.toDate)
    setSortBy(clearedFilters.sortBy)
    setOrdersPage(1)
  }

  const filteredOrders = useMemo(() => {
    const query = search.trim().toLowerCase()
    return workspace.orders.filter((order) => {
      const matchesSearch = !query || [
        order.number, order.customerName, order.service, order.description, order.currentDepartment,
      ].some((value) => String(value || '').toLowerCase().includes(query))
      return !order.isDraft
        && matchesSearch
        && (orderStatus === 'All statuses' || order.status === orderStatus || (orderStatus === 'Overdue' && isOverdue(order)))
        && (paymentFilter === 'All payments' || order.paymentStatus === paymentFilter)
        && (staffFilter === 'All staff' || order.assignedTo === staffFilter)
        && (!fromDate || String(order.dueDate || '') >= fromDate)
        && (!toDate || String(order.dueDate || '') <= toDate)
    }).sort((left, right) => compareOrders(left, right, sortBy))
  }, [workspace.orders, search, orderStatus, paymentFilter, staffFilter, fromDate, toDate, sortBy])
  const orderPageSize = 10
  const orderPages = Math.max(1, Math.ceil(filteredOrders.length / orderPageSize))
  const visibleOrders = filteredOrders.slice((ordersPage - 1) * orderPageSize, ordersPage * orderPageSize)

  useEffect(() => {
    setOrdersPage(1)
  }, [search, orderStatus, paymentFilter, staffFilter, fromDate, toDate])

  function toggleOrderSelection(id) {
    setSelectedOrderIds((current) => current.includes(id)
      ? current.filter((entry) => entry !== id)
      : [...current, id])
  }

  function exportOrdersCsv() {
    const fields = ['Order #', 'Customer', 'Service', 'Created', 'Due date', 'Current department', 'Status', 'Payment status', 'Total', 'Balance']
    const rows = filteredOrders.map((order) => [
      order.number,
      order.customerName,
      order.service,
      order.createdAt,
      order.dueDate,
      order.currentDepartment || '',
      order.status,
      order.paymentStatus,
      order.total,
      Math.max(0, Number(order.total || 0) - Number(order.deposit || 0)),
    ])
    const csv = [fields, ...rows].map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\n')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    link.download = 'job-orders.csv'
    link.click()
    URL.revokeObjectURL(link.href)
  }

  function openOrder(order = null) {
    setFormErrors({})
    if (order) {
      const customer = workspace.customers.find((entry) => entry.id === order.customerId)
        || workspace.customers.find((entry) => entry.email && entry.email.toLowerCase() === String(order.customerEmail || '').toLowerCase())
        || workspace.customers.find((entry) => entry.name && entry.name.toLowerCase() === String(order.customerName || '').toLowerCase())
      setRecordForm({
        ...order,
        customerId: order.customerId || customer?.id || '',
        total: String(order.total ?? ''),
        deposit: String(order.deposit ?? ''),
        discount: Number(order.discount) || 0,
        lineItems: Array.isArray(order.lineItems) && order.lineItems.length
          ? order.lineItems.map((item) => ({
            quantity: item.quantity || 1,
            unit: item.unit || '',
            item: item.item || order.service || '',
            unitPrice: Number(item.unitPrice ?? item.price) || 0,
          }))
          : [{
            quantity: Number(order.quantity) || 1,
            unit: order.unit || '',
            item: order.service || '',
            unitPrice: (Number(order.price ?? order.total) || 0) / (Number(order.quantity) || 1),
          }],
        assignedDepartments: Array.isArray(order.assignedDepartments) ? order.assignedDepartments : [],
      })
    } else {
      setRecordForm({
        number: nextOrderNumber(workspace.orders, workspace.settings?.orderPrefix || 'JO'),
        customerId: '',
        customerName: '',
        customerPhone: '',
        customerEmail: '',
        customerAddress: '',
        service: '',
        description: '',
        status: 'New',
        priority: 'Normal',
        paymentStatus: 'Unpaid',
        paymentMethod: '',
        discount: 0,
        total: '',
        deposit: '0',
        dueDate: todayISO(),
        dueTime: '16:00',
        currentDepartment: '',
        assignedDepartments: [],
        createdAt: todayISO(),
        lineItems: [{ quantity: 1, unit: '', item: '', unitPrice: 0 }],
        history: [],
        paymentHistory: [],
      })
    }
    setRecordModal('order')
  }

  function cancelOrder(order) {
    if (['Completed', 'Cancelled'].includes(order.status) || !window.confirm(`Cancel ${order.number}?`)) return
    const reason = window.prompt('Why is this job order being cancelled?')
    if (!reason?.trim()) return
    const quantity = Number(order.quantity) || 1
    const lineItems = Array.isArray(order.lineItems) && order.lineItems.length
      ? order.lineItems
      : [{ quantity, unit: order.unit || '', item: order.service || '', unitPrice: (Number(order.price ?? order.total) || 0) / quantity }]
    void submitOrder(null, { ...order, lineItems, status: 'Cancelled', cancelReason: reason.trim() })
  }

  function openCustomer(customer = null) {
    setFormErrors({})
    setRecordForm(customer
      ? { ...customer }
      : { id: makeId(), name: '', email: '', phone: '', address: '' })
    setRecordModal('customer')
  }

  async function persist(nextWorkspace, message) {
    setSaving(true)
    try {
      const latest = safeWorkspace(await fetchCloudWorkspace())
      const merged = { ...latest }
      for (const collection of ['orders', 'customers']) {
        const baseById = new Map(workspace[collection].map((entry) => [entry.id, entry]))
        const latestById = new Map(latest[collection].map((entry) => [entry.id, entry]))
        const changed = nextWorkspace[collection].filter((entry) => {
          const base = baseById.get(entry.id)
          return !base || stableSerialize(base) !== stableSerialize(entry)
        })
        for (const entry of changed) {
          const base = baseById.get(entry.id)
          const current = latestById.get(entry.id)
          if ((base && (!current || stableSerialize(base) !== stableSerialize(current)))
            || (!base && current)) {
            throw new Error('This record changed in another session. Refresh the page and try again.')
          }
        }
        const changedById = new Map(changed.map((entry) => [entry.id, entry]))
        merged[collection] = latest[collection].map((entry) => changedById.get(entry.id) || entry)
        merged[collection].push(...changed.filter((entry) => !latestById.has(entry.id)))
      }
      const knownActivityIds = new Set(workspace.activity.map((entry) => entry.id))
      const newActivity = nextWorkspace.activity.filter((entry) => !knownActivityIds.has(entry.id))
      merged.activity = [...newActivity, ...latest.activity]
      const saved = await saveCloudWorkspace(merged)
      if (!saved) throw new Error('The shared workspace was not saved. Check your Supabase connection.')
      setWorkspace(safeWorkspace(merged))
      setRecordModal('')
      setViewOrder(null)
      onNotice(message, 'success')
    } catch (error) {
      onNotice(error instanceof Error ? error.message : 'Unable to save the shared workspace.', 'error')
    } finally {
      setSaving(false)
    }
  }

  async function submitCustomer(event) {
    event.preventDefault()
    const name = String(recordForm.name || '').trim()
    if (!name) {
      setFormErrors({ name: 'Customer name is required.' })
      return
    }
    const customer = {
      ...recordForm,
      name,
      email: String(recordForm.email || '').trim(),
      phone: String(recordForm.phone || '').trim(),
      address: String(recordForm.address || '').trim(),
    }
    const customers = workspace.customers.some((entry) => entry.id === customer.id)
      ? workspace.customers.map((entry) => entry.id === customer.id ? customer : entry)
      : [customer, ...workspace.customers]
    const orders = workspace.orders.map((order) => order.customerId === customer.id
      ? {
        ...order,
        customerName: customer.name,
        customerEmail: customer.email,
        customerPhone: customer.phone,
        customerAddress: customer.address,
      }
      : order)
    const next = {
      ...workspace,
      customers,
      orders,
      activity: [activityEntry(`Customer ${customer.name} ${workspace.customers.some((entry) => entry.id === customer.id) ? 'updated' : 'created'} by Administrator`), ...workspace.activity],
    }
    await persist(next, 'Customer saved.')
  }

  async function submitOrder(event, orderOverride = null) {
    event?.preventDefault()
    const source = orderOverride || recordForm
    const errors = {}
    const lineItems = Array.isArray(source.lineItems) ? source.lineItems : []
    const savedLineItems = lineItems.map((item) => ({
      quantity: Number(item.quantity) || 0,
      unit: item.unit || '',
      item: String(item.item || '').trim(),
      unitPrice: Math.max(0, Number(item.unitPrice) || 0),
    }))
    const service = savedLineItems.map((item) => item.item).filter(Boolean).join(', ')
    const subtotal = savedLineItems.reduce((sum, item) => sum + Math.max(0, item.quantity) * item.unitPrice, 0)
    const discount = Number(source.discount) || 0
    const total = Math.max(0, subtotal - discount)
    if (!String(source.number || '').trim()) errors.number = 'Job order number is required.'
    if (!String(source.customerName || '').trim()) errors.customerName = 'Customer name is required.'
    if (!service) errors.service = 'Add at least one job item.'
    if (savedLineItems.some((item) => !item.item || item.quantity < 1)) errors.service = 'Each item needs a name and a quantity of at least one.'
    if (!source.dueDate) errors.dueDate = 'Due date is required.'
    if (discount < 0 || Number(source.deposit) < 0) errors.amounts = 'Amounts cannot be negative.'
    setFormErrors(errors)
    if (Object.keys(errors).length) return

    const route = Array.isArray(source.assignedDepartments) ? source.assignedDepartments : []
    const existing = workspace.orders.find((order) => order.id === source.id)
    const initialDepartment = route.includes(source.currentDepartment)
      ? source.currentDepartment
      : (route[0] || '')
    const isCancelling = Boolean(existing && existing.status !== 'Cancelled' && source.status === 'Cancelled')
    const nextDepartment = source.status === 'Completed'
      ? route[route.indexOf(initialDepartment) + 1]
      : ''
    const order = {
      ...source,
      id: source.id || makeId(),
      number: String(source.number).trim(),
      customerName: String(source.customerName).trim(),
      customerPhone: String(source.customerPhone || '').trim(),
      customerEmail: String(source.customerEmail || '').trim(),
      customerAddress: String(source.customerAddress || '').trim(),
      service,
      lineItems: savedLineItems,
      quantity: savedLineItems.reduce((sum, item) => sum + item.quantity, 0),
      unit: savedLineItems[0]?.unit || '',
      price: subtotal,
      discount,
      total,
      deposit: Number(source.deposit) || 0,
      currentDepartment: nextDepartment || initialDepartment,
      assignedDepartments: route,
      createdAt: existing?.createdAt || source.createdAt || todayISO(),
      isDraft: Boolean(source.isDraft),
      completedAt: source.status === 'Completed' && !nextDepartment ? (existing?.completedAt || todayISO()) : '',
      completedDepartments: source.status === 'Completed'
        ? [...new Set([...(source.completedDepartments || []), initialDepartment].filter(Boolean))]
        : (source.completedDepartments || []),
      status: nextDepartment ? 'Pending' : (!existing && !source.isDraft && source.status === 'New' ? 'Pending' : source.status),
      history: [
        ...(source.history || []),
        { status: nextDepartment ? 'Pending' : (!existing && !source.isDraft && source.status === 'New' ? 'Pending' : source.status), user: 'Administrator', date: todayISO(), note: isCancelling ? `Order cancelled: ${source.cancelReason}` : nextDepartment ? `${initialDepartment} completed; routed to ${nextDepartment}` : 'Updated by Administrator' },
      ],
    }
    const orders = existing
      ? workspace.orders.map((entry) => entry.id === order.id ? order : entry)
      : [order, ...workspace.orders]
    const customerIndex = workspace.customers.findIndex((customer) => customer.id === order.customerId)
    const customer = {
      id: order.customerId || makeId(),
      name: order.customerName,
      phone: order.customerPhone,
      email: order.customerEmail,
      address: order.customerAddress,
    }
    order.customerId = customer.id
    const customers = customerIndex >= 0
      ? workspace.customers.map((entry, index) => index === customerIndex ? { ...entry, ...customer } : entry)
      : [customer, ...workspace.customers]
    const next = {
      ...workspace,
      orders: orders.map((entry) => entry.id === order.id ? order : entry),
      customers,
      activity: [activityEntry(existing && String(existing.dueDate || '') !== String(order.dueDate || '')
        ? `Production schedule for Job Order ${order.number} changed by Administrator: due date ${existing.dueDate || 'not set'} to ${order.dueDate || 'not set'}`
        : `Job order ${order.number} ${isCancelling ? 'cancelled' : existing ? 'updated' : 'created'} by Administrator`), ...workspace.activity],
    }
    await persist(next, isCancelling ? 'Order cancelled.' : existing ? 'Job order updated.' : 'Job order created.')
  }

  function setField(key, value) {
    setRecordForm((current) => ({ ...current, [key]: value }))
  }

  const heading = page === 'Job Orders' ? ['Job orders', '']
    : page === 'Customers' ? ['Customers', 'View and manage customer records in the shared workspace.']
      : page === 'Reports' ? ['Generate reports', 'Choose records, date range, filters, and columns for your report.']
        : page === 'Department Workload' ? ['Department workload', 'Live workload, overdue tasks, quality reviews, and schedule by department.']
        : page === 'Dashboard' ? ['Dashboard', 'System overview across user accounts and shared Job Order records.']
        : [page, 'Review administrative workspace information.']

  if ((loading || loadError) && page === 'Dashboard') return <div className="page-content admin-page"><AdminOverview workspace={workspace} accounts={accounts} loading={loading} error={loadError} /><DashboardAnalytics orders={[]} loading={loading} error={loadError} onStatus={() => {}} /></div>
  if (loading) return <div className="page-content admin-page"><div className="admin-empty">Loading shared workspace...</div></div>
  if (loadError) return <div className="page-content admin-page"><div className="admin-notice error" role="alert">{loadError}</div></div>

  return (
    <div className={`page-content admin-page ${page === 'Customers' ? 'page-transition' : ''} ${page === 'Job Orders' ? 'content-page admin-orders-page' : ''}`}>
      {page !== 'Customers' && <header className={page === 'Job Orders' ? 'page-header' : 'admin-header'}>
        <div><span className={page === 'Job Orders' ? 'eyebrow' : 'admin-eyebrow'}>{page === 'Job Orders' ? 'ORDER MANAGEMENT' : 'ADMINISTRATION'}</span><h1>{heading[0]}</h1>{heading[1] && <p className={page === 'Job Orders' ? 'muted' : ''}>{heading[1]}</p>}</div>
      </header>}

      {page === 'Dashboard' && (
        <AdminDashboard workspace={workspace} accounts={accounts} onNavigate={onNavigate} onStatus={(status) => { setOrderStatus(status); onNavigate('Job Orders') }} />
      )}

      {page === 'Job Orders' && (
        <section className="surface-card orders-page-card">
          <div className="filter-toolbar">
            <label className="search-field"><span aria-hidden="true">⌕</span><input aria-label="Search job orders" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search order, customer or service" /></label>
            <div className="order-sort-menu" ref={filterMenuRef}>
              <button className="order-sort-trigger" type="button" aria-expanded={isFilterMenuOpen} aria-controls="order-sort-panel" onClick={() => isFilterMenuOpen ? setIsFilterMenuOpen(false) : openFilterMenu()}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16M7 12h10M10 17h4" /></svg><span>Sort &amp; filter</span><svg className="order-sort-chevron" aria-hidden="true" viewBox="0 0 24 24"><path d="m7 10 5 5 5-5" /></svg></button>
              {isFilterMenuOpen && <div className="order-sort-panel" id="order-sort-panel">
                <label>Sort by<select aria-label="Sort orders" value={draftFilters.sortBy} onChange={(event) => setDraftFilters((current) => ({ ...current, sortBy: event.target.value }))}><option value="dueDate">Due date</option><option value="createdAt">Created</option><option value="number">Order number</option><option value="status">Status</option></select></label>
                <label>Status<select aria-label="Filter by status" value={draftFilters.orderStatus} onChange={(event) => setDraftFilters((current) => ({ ...current, orderStatus: event.target.value }))}><option>All statuses</option>{ORDER_STATUSES.map((status) => <option key={status}>{status}</option>)}<option>Overdue</option></select></label>
                <label>Payment<select aria-label="Filter by payment" value={draftFilters.paymentFilter} onChange={(event) => setDraftFilters((current) => ({ ...current, paymentFilter: event.target.value }))}><option>All payments</option><option>Unpaid</option><option>Partial</option><option>Paid</option></select></label>
                <label>Staff<select aria-label="Filter by staff" value={draftFilters.staffFilter} onChange={(event) => setDraftFilters((current) => ({ ...current, staffFilter: event.target.value }))}><option>All staff</option>{accounts.filter((account) => account.role === 'staff').map((account) => <option value={account.id} key={account.id}>{account.displayName || account.email}</option>)}</select></label>
                <DateRangePicker fromDate={draftFilters.fromDate} toDate={draftFilters.toDate} formatDate={dateValue} onChange={(nextFromDate, nextToDate) => setDraftFilters((current) => ({ ...current, fromDate: nextFromDate, toDate: nextToDate }))} />
                <div className="order-sort-actions"><button className="button button-quiet" type="button" onClick={resetFilters}>Reset</button><button className="button button-primary" type="button" onClick={applyFilters}>Apply</button></div>
              </div>}
            </div>
          </div>
          <div className="table-scroll">
            <table className="data-table orders-table">
              <thead><tr><th><input type="checkbox" aria-label="Select all orders on page" checked={visibleOrders.length > 0 && visibleOrders.every((order) => selectedOrderIds.includes(order.id))} onChange={(event) => setSelectedOrderIds(event.target.checked ? [...new Set([...selectedOrderIds, ...visibleOrders.map((order) => order.id)])] : selectedOrderIds.filter((id) => !visibleOrders.some((order) => order.id === id)))} /></th><th>Order #</th><th>Customer</th><th>Service / Job</th><th>Created</th><th>Due date</th><th>Current department</th><th>Status</th><th>Payment</th><th>Total</th><th>Actions</th></tr></thead>
              <tbody>{visibleOrders.map((order) => {
                const overdue = isOverdue(order)
                const displayStatus = overdue ? 'Overdue' : order.status === 'Completed' ? 'Finished' : order.status || 'New'
                return <tr key={order.id}>
                  <td><input type="checkbox" aria-label={`Select ${order.number}`} checked={selectedOrderIds.includes(order.id)} onChange={() => toggleOrderSelection(order.id)} /></td>
                  <td><button className="link-button" type="button" onClick={() => setViewOrder(order)}>{order.number || '—'}</button></td>
                  <td>{order.customerName || '—'}</td><td>{order.service || '—'}</td>
                  <td>{formatDate(order.createdAt)}</td>
                  <td className={overdue ? 'text-danger' : ''}>{formatDate(order.dueDate)}</td>
                  <td>{order.currentDepartment || <span className="muted">Not routed</span>}</td>
                  <td><StatusBadge status={overdue ? 'Overdue' : order.status || 'New'} label={displayStatus} /></td>
                  <td><span className={`payment-pill payment-${String(order.paymentStatus || 'Unpaid').toLowerCase()}`}>{order.paymentStatus || 'Unpaid'}</span></td>
                  <td>{formatMoney(order.total)}</td>
                  <td><OrderActionMenu onView={() => setViewOrder(order)} onEdit={() => openOrder(order)} onCancel={() => cancelOrder(order)} canCancel={!['Completed', 'Cancelled'].includes(order.status)} /></td>
                </tr>
              })}
              {!visibleOrders.length && <tr><td colSpan="11"><div className="empty-state"><span className="empty-icon">⌕</span><strong>No orders match these filters</strong><p>Try clearing some filters or create a new order.</p></div></td></tr>}</tbody>
            </table>
          </div>
          <div className="pagination"><span>Showing {filteredOrders.length ? (ordersPage - 1) * orderPageSize + 1 : 0}–{Math.min(ordersPage * orderPageSize, filteredOrders.length)} of {filteredOrders.length}</span><div><button className="button button-small" type="button" disabled={ordersPage <= 1} onClick={() => setOrdersPage((current) => current - 1)}>Previous</button><span>Page {ordersPage} of {orderPages}</span><button className="button button-small" type="button" disabled={ordersPage >= orderPages} onClick={() => setOrdersPage((current) => current + 1)}>Next</button></div></div>
        </section>
      )}

      {page === 'Customers' && (
        <AdminCustomersPage workspace={workspace} onEditCustomer={openCustomer} onViewOrder={setViewOrder} />
      )}

      {page === 'Reports' && (
        <AdminReports accounts={accounts} workspace={workspace} onViewOrder={setViewOrder} />
      )}

      {page === 'Department Workload' && (
        <DepartmentWorkloadDashboard
          onViewOrder={(order) => {
            const workspaceOrder = workspace.orders.find((entry) => entry.id === order.id)
            if (workspaceOrder) setViewOrder(workspaceOrder)
            else onNotice('This Job Order is no longer available in the shared workspace. Refresh and try again.', 'error')
          }}
          onEditOrder={(order) => {
            const workspaceOrder = workspace.orders.find((entry) => entry.id === order.id)
            if (workspaceOrder) openOrder(workspaceOrder)
            else onNotice('This Job Order is no longer available in the shared workspace. Refresh and try again.', 'error')
          }}
        />
      )}

      {recordModal === 'customer' && (
        <div className="modal-backdrop" role="presentation">
          <section className="admin-modal admin-record-modal" role="dialog" aria-modal="true" aria-labelledby="record-modal-title">
            <div className="modal-header"><div><span>CUSTOMER RECORD</span><h2 id="record-modal-title">{workspace.customers.some((customer) => customer.id === recordForm.id) ? 'Edit customer' : 'Add customer'}</h2></div><button type="button" aria-label="Close dialog" onClick={() => setRecordModal('')}>×</button></div>
            <form onSubmit={submitCustomer}>
              <div className="admin-form-grid">
                <label><span>Customer name</span><input autoFocus value={recordForm.name || ''} onChange={(event) => setField('name', event.target.value)} />{formErrors.name && <small className="field-error">{formErrors.name}</small>}</label>
                <label><span>Email</span><input type="email" value={recordForm.email || ''} onChange={(event) => setField('email', event.target.value)} /></label>
                <label><span>Phone</span><input type="tel" value={recordForm.phone || ''} onChange={(event) => setField('phone', event.target.value)} /></label>
                <label><span>Address</span><input value={recordForm.address || ''} onChange={(event) => setField('address', event.target.value)} /></label>
              </div>
              <div className="modal-actions"><button className="admin-secondary" type="button" onClick={() => setRecordModal('')}>Cancel</button><button className="admin-primary" type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save customer'}</button></div>
            </form>
          </section>
        </div>
      )}

      {recordModal === 'order' && <SecretaryOrderModal
        order={recordForm}
        workspace={workspace}
        role="admin"
        onClose={() => setRecordModal('')}
        onSave={(savedOrder) => { void submitOrder(null, savedOrder) }}
        onAddCustomer={() => {}}
      />}

      {viewOrder && <SecretaryOrderModal
        order={viewOrder}
        workspace={workspace}
        role="admin"
        readOnly
        onClose={() => setViewOrder(null)}
        onSave={() => {}}
        onAddCustomer={() => {}}
      />}
    </div>
  )
}
