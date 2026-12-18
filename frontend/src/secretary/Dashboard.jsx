import { useEffect, useId, useMemo, useRef, useState } from 'react'
import DashboardAnalytics, { StatusBadge as AnalyticsStatusBadge } from '../shared/DashboardAnalytics'
import DateRangePicker from '../shared/DateRangePicker'
import OrderActionMenu from '../shared/OrderActionMenu'
import logo from '../viber_image_2026-12-01_13-03-53-342.webp'
import {
  ORDER_STATUSES,
  compareOrders,
  dateAfterDays,
  formatDate,
  formatMoney,
  isOverdue,
  loadWorkspace,
  nextOrderNumber,
  saveWorkspace,
  todayISO,
} from './data'
import {
  cloudEnabled,
  fetchCloudWorkspace,
  fetchOrderStepAssignmentHistory,
  fetchSecretaryOrderProgress,
  fetchSecretaryOrderStepStates,
  saveCloudWorkspace,
  subscribeToCloudWorkspace,
  subscribeToSecretaryOrderProgress,
} from './supabaseStore'
import { fetchStaffDirectory } from '../lib/staffStore'
import { getAppAccountStatus, getUserAppRole } from '../lib/appRole'
import { supabase } from '../lib/supabase'
import { calculateOrderPricing } from '../shared/orderPricing'
import { addOrderPayment, getPaymentStatus } from '../shared/paymentStatus'
import { fetchIvmscStatuses, subscribeToIvmscStatus } from '../lib/ivmscIntegration'
import BrandLoading from '../shared/BrandLoading'
import AppAlert from '../shared/AppAlert'
import './dashboard.css'

const SESSION_KEY = 'rgSimbulanSecretarySession'
const SECRETARY_PAGE_KEY = 'rgSimbulanSecretaryPage'
const NAV_ITEMS = [
  ['Dashboard', <svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="1" /><rect x="13.5" y="3.5" width="7" height="7" rx="1" /><rect x="3.5" y="13.5" width="7" height="7" rx="1" /><rect x="13.5" y="13.5" width="7" height="7" rx="1" /></svg>],
  ['Job Orders', <svg viewBox="0 0 24 24"><path d="M8 5H5.5v15h13V5H16M9 4h6v3H9zM8.5 11h7M8.5 15h7" /></svg>],
  ['Customers', <svg viewBox="0 0 24 24"><circle cx="12" cy="7.5" r="3.25" /><path d="M5 20v-1a7 7 0 0 1 14 0v1z" /></svg>],
  ['Schedule / Calendar', <svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01" /></svg>],
  ['Staff / Assignments', <svg viewBox="0 0 24 24"><circle cx="8.5" cy="8" r="2.75" /><circle cx="16.5" cy="9" r="2.25" /><path d="M3.5 19v-1a5 5 0 0 1 10 0v1zM14.5 14a4.5 4.5 0 0 1 6 4v1h-5" /></svg>],
  ['Reports', <svg viewBox="0 0 24 24"><path d="M4 20V4M4 20h17M8 16v-4h3v4M14 16V8h3v8M20 16V5" /></svg>],
]
const SECRETARY_PAGES = [...NAV_ITEMS.map(([label]) => label).filter((label) => label !== 'Create Order'), 'Settings', 'Notifications']
const PIPELINE = ['New', 'Pending', 'Confirmed', 'In Progress', 'Quality Check', 'Ready for Delivery', 'Completed']
const JOB_ORDER_FILTER_STATUSES = ORDER_STATUSES.filter((status) => !['New', 'Confirmed', 'Quality Check', 'On Hold'].includes(status))
const PAYMENT_METHODS = ['Cash', 'Bank transfer', 'GCash', 'Card', 'Cheque']
const DISCOUNT_PERCENTAGES = [0, 10, 30, 50, 80]
const UNIT_OPTIONS = ['GAL', 'GALS', 'LM', 'LOT', 'LOTS', 'PAIR', 'PAIRS', 'PANEL', 'PANELS', 'PC', 'PCS', 'SET', 'SETS', 'SQM']
const ASSIGNMENT_DEPARTMENTS = ['LAMINATION', 'CNC', 'MILLING', 'ASSEMBLY', 'FINISHING', 'UPHOLSTERY', 'METALWORK', 'GLASSWORK', 'STONEWORK']
const REPORT_COLUMNS = [
  ['number', 'Order #'],
  ['createdAt', 'Created date'],
  ['customerName', 'Customer'],
  ['service', 'Service / item'],
  ['dueDate', 'Due date'],
  ['assignedTo', 'Assigned staff'],
  ['status', 'Order status'],
  ['paymentStatus', 'Payment status'],
  ['priority', 'Priority'],
  ['total', 'Order total'],
  ['deposit', 'Amount paid'],
  ['balance', 'Balance'],
]
const REPORT_PAYMENT_STATUSES = ['Unpaid', 'Partial', 'Paid']
const initials = (name = '') => name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()
const MINUTE_MS = 60 * 1000
const parseTimestamp = (value) => {
  const time = new Date(value || 0).getTime()
  return Number.isFinite(time) ? time : 0
}
const formatDuration = (milliseconds) => {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return '0m'
  if (milliseconds < MINUTE_MS) return '<1m'
  const totalMinutes = Math.floor(milliseconds / MINUTE_MS)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}
const formatTimeAgo = (value, now = Date.now()) => {
  const time = parseTimestamp(value)
  if (!time) return ''
  const elapsed = now - time
  return elapsed < MINUTE_MS ? 'just now' : `${formatDuration(elapsed)} ago`
}
const normalizePhoneInput = (value) => {
  const digits = String(value).replace(/\D/g, '')
  if (!digits || digits === '0') return digits
  const phone = digits.startsWith('09') ? digits : `09${digits.startsWith('0') ? digits.slice(1) : digits}`
  return phone.slice(0, 11)
}
const getReportValue = (order, key, staffById) => {
  if (key === 'assignedTo') return staffById[order.assignedTo]?.name || 'Unassigned'
  if (key === 'balance') return Math.max(0, Number(order.total || 0) - Number(order.deposit || 0))
  return order[key] ?? ''
}
const formatReportValue = (value, key) => {
  if (['total', 'deposit', 'balance'].includes(key)) return formatMoney(Number(value) || 0)
  if (['createdAt', 'dueDate'].includes(key)) return value ? formatDate(value) : '—'
  return value === '' || value == null ? '—' : String(value)
}
const toLocalISODate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const getCurrentWeekRange = () => {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  const end = new Date(start)
  end.setDate(end.getDate() + 6)
  return { fromDate: toLocalISODate(start), toDate: toLocalISODate(end) }
}
const getCurrentMonthRange = () => {
  const today = new Date()
  return {
    fromDate: toLocalISODate(new Date(today.getFullYear(), today.getMonth(), 1)),
    toDate: toLocalISODate(new Date(today.getFullYear(), today.getMonth() + 1, 0)),
  }
}
const buildReportData = (orders, staffById, settings) => {
  if (!settings) return { groups: [], orders: [], total: 0, collected: 0, balance: 0 }
  const filteredOrders = orders.filter((order) => {
    if (order.isDraft) return false
    const reportDate = String(order[settings.dateBy] || '').slice(0, 10)
    const orderItems = Array.isArray(order.lineItems) && order.lineItems.length
      ? order.lineItems.map((item) => item.item)
      : [order.service]
    return (!settings.fromDate || reportDate >= settings.fromDate)
      && (!settings.toDate || reportDate <= settings.toDate)
      && (!settings.statuses.length || settings.statuses.includes(order.status))
      && (!settings.paymentStatuses.length || settings.paymentStatuses.includes(order.paymentStatus))
      && (!settings.customer || order.customerName === settings.customer)
      && (!settings.item || orderItems.includes(settings.item))
      && (!settings.staff || order.assignedTo === settings.staff)
  })
  const compareOrders = (left, right) => {
    const leftValue = getReportValue(left, settings.sortBy, staffById)
    const rightValue = getReportValue(right, settings.sortBy, staffById)
    const comparison = typeof leftValue === 'number' && typeof rightValue === 'number'
      ? leftValue - rightValue
      : String(leftValue).localeCompare(String(rightValue), undefined, { numeric: true, sensitivity: 'base' })
    return settings.sortDirection === 'desc' ? -comparison : comparison
  }
  let groups
  if (settings.groupBy) {
    const byGroup = new Map()
    filteredOrders.forEach((order) => {
      const label = String(getReportValue(order, settings.groupBy, staffById) || 'Unassigned')
      byGroup.set(label, [...(byGroup.get(label) || []), order])
    })
    groups = [...byGroup.entries()]
      .sort(([left], [right]) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }))
      .map(([label, groupOrders]) => ({ label, orders: groupOrders.sort(compareOrders) }))
  } else {
    groups = filteredOrders.length ? [{ label: '', orders: filteredOrders.sort(compareOrders) }] : []
  }
  const reportOrders = groups.flatMap((group) => group.orders)
  return {
    groups,
    orders: reportOrders,
    total: reportOrders.reduce((sum, order) => sum + Number(order.total || 0), 0),
    collected: reportOrders.reduce((sum, order) => sum + Number(order.deposit || 0), 0),
    balance: reportOrders.reduce((sum, order) => sum + Math.max(0, Number(order.total || 0) - Number(order.deposit || 0)), 0),
  }
}
const blankOrder = (orders, settings) => ({
  id: '',
  number: nextOrderNumber(orders, settings?.orderPrefix || 'JO'),
  customerId: '',
  service: '',
  type: 'Custom Furniture',
  description: '',
  quantity: 1,
  unit: '',
  lineItems: [{ quantity: 1, unit: '', item: '', unitPrice: '' }],
  price: 0,
  discount: 0,
  discountPercent: 0,
  priority: 'Normal',
  dueDate: todayISO(),
  assignedTo: '',
  assignedDepartments: [],
  status: 'New',
  paymentStatus: 'Unpaid',
  deposit: '',
  paymentMethod: '',
  files: [],
  notes: [],
  paymentHistory: [],
  history: [],
})

const customerLookupKey = (customer) => {
  const email = String(customer?.email || '').trim().toLowerCase()
  const name = String(customer?.name || customer?.customerName || '').trim().toLowerCase()
  return email || name
}

const stableSerialize = (value) => {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

const reconcileCustomersWithOrders = (workspace) => {
  const customers = [...(workspace.customers || [])]
  const customerById = new Map(customers.map((customer) => [customer.id, customer]))
  const customerByKey = new Map(customers.map((customer) => [customerLookupKey(customer), customer]).filter(([key]) => key))

  const orders = (workspace.orders || []).map((order, index) => {
    const orderWithPaymentStatus = {
      ...order,
      paymentStatus: getPaymentStatus(order.total, order.deposit),
    }
    const name = String(order.customerName || '').trim()
    if (!name) return orderWithPaymentStatus

    const key = customerLookupKey({ name, email: order.customerEmail })
    let customer = customerById.get(order.customerId) || customerByKey.get(key)

    if (!customer) {
      customer = {
        id: order.customerId || `cust-${order.id || order.number || index}`,
        name,
        phone: order.customerPhone || '',
        email: order.customerEmail || '',
        address: order.customerAddress || '',
      }
      customers.push(customer)
    } else {
      const updatedCustomer = {
        ...customer,
        name,
        phone: order.customerPhone || customer.phone || '',
        email: order.customerEmail || customer.email || '',
        address: order.customerAddress || customer.address || '',
      }
      const customerIndex = customers.findIndex((entry) => entry.id === customer.id)
      if (customerIndex >= 0) customers[customerIndex] = updatedCustomer
      customer = updatedCustomer
    }

    customerById.set(customer.id, customer)
    const customerKey = customerLookupKey(customer)
    if (customerKey) customerByKey.set(customerKey, customer)
    return order.customerId === customer.id
      ? orderWithPaymentStatus
      : { ...orderWithPaymentStatus, customerId: customer.id }
  })

  return { ...workspace, customers, orders }
}

const getOrderFormValues = (order, workspace) => {
  const defaults = blankOrder(workspace.orders, workspace.settings)
  if (!order) {
    return {
      ...defaults,
      customerName: '',
      customerPhone: '',
      customerEmail: '',
      customerAddress: '',
    }
  }

  const linkedCustomer = workspace.customers.find((customer) => customer.id === order.customerId)
  const lineItems = Array.isArray(order.lineItems)
    ? order.lineItems.map((item) => ({
      quantity: item?.quantity ?? 1,
      unit: item?.unit || '',
      item: String(item?.item ?? item?.service ?? ''),
      unitPrice: Number(item?.unitPrice ?? item?.price ?? order.price ?? 0),
    }))
    : []
  const hasSavedItems = lineItems.some((item) => item.item.trim())

  return {
    ...defaults,
    ...order,
    lineItems: hasSavedItems
      ? lineItems
      : [{ quantity: order.quantity ?? 1, unit: order.unit || '', item: String(order.service || ''), unitPrice: Number(order.price || 0) }],
    customerId: order.customerId || linkedCustomer?.id || '',
    customerName: order.customerName || linkedCustomer?.name || '',
    customerPhone: String(order.customerPhone || linkedCustomer?.phone || '').replace(/\D/g, '').slice(0, 11),
    customerEmail: order.customerEmail || linkedCustomer?.email || '',
    customerAddress: order.customerAddress || linkedCustomer?.address || '',
    description: order.description || '',
    price: order.price ?? 0,
    discount: order.discount ?? 0,
    discountPercent: order.discountPercent ?? (Number(order.discount) > 0 ? '' : 0),
    deposit: Number(order.deposit) > 0 ? order.deposit : '',
    materialPov: order.materialPov || {},
    assignedDepartments: Array.isArray(order.assignedDepartments) ? order.assignedDepartments : [],
  }
}

const isValidGmailAddress = (value) => {
  const normalized = value.trim().toLowerCase()
  if (normalized.length > 254) return false
  const [localPart, domain, ...extra] = normalized.split('@')
  if (!localPart || domain !== 'gmail.com' || extra.length) return false

  const [username, tag, ...extraTags] = localPart.split('+')
  const validUsername = username.length <= 30
    && /^[a-z0-9.]+$/.test(username)
    && !username.startsWith('.')
    && !username.endsWith('.')
    && !username.includes('..')
  const validTag = tag === undefined || (
    /^[a-z0-9.-]+$/.test(tag)
    && !tag.startsWith('.')
    && !tag.endsWith('.')
    && !tag.includes('..')
  )

  return validUsername && validTag && extraTags.length === 0
}

const normalizeWholePesoInput = (value) => (String(value).match(/^\d+/)?.[0] || '').replace(/^0+/, '')

function Icon({ children, className = '' }) {
  return <span aria-hidden="true" className={`icon ${className}`}>{children}</span>
}

function Avatar({ name, color = 'green' }) {
  return <span className={`avatar avatar-${color}`}>{initials(name)}</span>
}

function getRouteStatus(order, steps = []) {
  if (!steps.length) return order.status || 'Pending'
  if (steps.every((step) => step.status === 'Completed')) return 'Completed'
  const hasAcceptedStep = steps.some((step) => step.assigned_staff_id || step.started_by || step.completed_by || !['Pending', 'Locked'].includes(step.status))
  return hasAcceptedStep ? 'In Progress' : 'Pending'
}

function StatusBadge({ order, workflowStatus = order.status }) {
  const overdue = isOverdue({ ...order, status: workflowStatus })
  const rawLabel = overdue ? 'Overdue' : order.isDraft ? 'Draft' : workflowStatus
  const label = rawLabel === 'Completed' ? 'Served' : (rawLabel || 'New')
  const statusForClass = overdue ? 'Overdue' : order.isDraft ? 'Draft' : workflowStatus || 'New'
  return <AnalyticsStatusBadge status={statusForClass} label={label} />
}

function CurrentDepartmentProgress({ order, steps = [], ivmscStatus = null }) {
  const savedDepartments = [...new Set((order.assignedDepartments || []).filter(Boolean))]

  // If GIBO hasn't completed the BOM yet, show "Waiting for BOM"
  const giboStatus = ivmscStatus?.gibo_status
  const waitingForBom = !giboStatus || giboStatus === 'pending' || giboStatus === 'bom_in_progress'
  if (waitingForBom && savedDepartments.length > 0 && !['Completed', 'Cancelled', 'In Progress', 'Quality Check', 'Ready for Delivery'].includes(order.status)) {
    return <span className="current-department-progress">
      <span className="muted-label">Waiting for BOM</span>
      <span className="department-step-dots" aria-label={`Department route: ${savedDepartments.join(', ')}`}>
        {savedDepartments.map((dept, index) => (
          <i key={`${dept}-${index}`} className="is-upcoming" title={dept} aria-label={`${dept}: waiting`} tabIndex="0" />
        ))}
      </span>
    </span>
  }

  const orderedLiveSteps = [...steps].sort((left, right) => left.sequence - right.sequence)
  const liveStepByDepartment = new Map(orderedLiveSteps.map((step) => [step.department.trim().toUpperCase(), step]))

  // Build route strictly from savedDepartments — ignore orphaned live steps
  // from departments that were removed in a subsequent edit.
  const routeDepartments = savedDepartments.length
    ? savedDepartments
    : orderedLiveSteps.map((step) => step.department)

  const liveSteps = routeDepartments.map((department) => (
    liveStepByDepartment.get(department.trim().toUpperCase()) || {
      department,
      status: (order.completedDepartments || []).includes(department) || order.status === 'Completed'
        ? 'Completed'
        : department === order.currentDepartment
          ? 'In Progress'
          : 'Pending',
    }
  ))

  const activeStep = liveSteps.find((step) => !['Completed', 'Locked'].includes(step.status))
  const department = activeStep?.department || order.currentDepartment || liveSteps.at(-1)?.department
  if (!department) return <span className="muted">Not routed</span>
  return <span className="current-department-progress"><span>{department}</span><span className="department-step-dots" aria-label={`Department route: ${liveSteps.map((step) => step.department).join(', ')}`}>{liveSteps.map((step, index) => {
    const state = step.status === 'Completed' ? 'is-completed' : step === activeStep ? 'is-current' : 'is-upcoming'
    return <i key={step.id || `${step.department}-${index}`} className={state} title={step.department} aria-label={`${step.department}: ${state === 'is-completed' ? 'served' : state === 'is-current' ? 'current department' : 'upcoming'}`} tabIndex="0" />
  })}</span></span>
}

function EmptyState({ title, message }) {
  return <div className="empty-state"><span className="empty-icon">⌕</span><strong>{title}</strong><p>{message}</p></div>
}

function MetricIcon({ name }) {
  if (name === 'orders') return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18H6zM9 7h6M9 11h6M9 15h4" /></svg>
  if (name === 'pending') return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10M7 21h10M8 3v5l4 4 4-4V3M16 21v-5l-4-4-4 4v5" /></svg>
  if (name === 'overdue') return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2.8 20h18.4L12 3ZM12 9v5M12 17h.01" /></svg>
  if (name === 'dueSoon') return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M7.5 3v4M16.5 3v4M3.5 10h17M12 13v4l2.5 1.5" /></svg>
  return iconText(name)
}

function iconText(name) { return name }

function MetricCard({ title, value, note, icon, tone, onClick, active }) {
  return (
    <button className={`metric-card metric-card-${tone} ${active ? 'metric-active' : ''}`} onClick={onClick} type="button">
      <span className={`metric-icon metric-${tone}`}><MetricIcon name={icon} /></span>
      <span className="metric-copy"><span>{title}</span><strong>{value}</strong><small>{note}</small></span>
      <span className="metric-arrow">↗</span>
    </button>
  )
}

function DepartmentProofModal({ department, images, onClose }) {
  return <div className="modal-backdrop proof-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section className="proof-modal" role="dialog" aria-modal="true" aria-labelledby="proof-modal-title"><header><div><p className="eyebrow">COMPLETION PROOF</p><h2 id="proof-modal-title">{department}</h2></div><button className="icon-button close-button" type="button" aria-label="Close proof images" onClick={onClose}>×</button></header><div className="proof-modal-body">{images.length ? <div className="proof-image-grid">{images.map((image, index) => <a key={`${department}-${index}`} href={image} target="_blank" rel="noreferrer"><img src={image} alt={`${department} completion proof ${index + 1}`} /><span>Open image {index + 1}</span></a>)}</div> : <p className="proof-empty">No proof images have been uploaded for this department.</p>}</div></section></div>
}

function DepartmentProgressView({ form, orderId, role }) {
  const [steps, setSteps] = useState([])
  const [assignmentHistory, setAssignmentHistory] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [proofStep, setProofStep] = useState(null)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), MINUTE_MS)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!orderId) {
      setLoading(false)
      return undefined
    }

    setSteps([])
    setAssignmentHistory([])
    setError('')
    setHistoryError('')
    setLoading(true)
    let active = true
    let loadedOnce = false
    let requestId = 0
    let unsubscribe = () => { }

    const refreshProgress = async () => {
      const currentRequestId = ++requestId
      if (!loadedOnce) setLoading(true)
      try {
        const progress = await fetchSecretaryOrderProgress(orderId)
        if (!active || currentRequestId !== requestId) return
        setSteps(progress)
        setError('')
        if (role === 'admin' || role === 'secretary') {
          try {
            setAssignmentHistory(await fetchOrderStepAssignmentHistory(orderId))
            setHistoryError('')
          } catch (historyLoadError) {
            if (!active || currentRequestId !== requestId) return
            setHistoryError(historyLoadError instanceof Error ? historyLoadError.message : 'Unable to load assignment history.')
          }
        } else {
          setAssignmentHistory([])
        }
      } catch (loadError) {
        if (!active || currentRequestId !== requestId) return
        setError(loadError instanceof Error ? loadError.message : 'Unable to load Staff progress.')
      } finally {
        if (active && currentRequestId === requestId) {
          loadedOnce = true
          setLoading(false)
        }
      }
    }

    void refreshProgress()
    subscribeToSecretaryOrderProgress(() => { void refreshProgress() }, (subscriptionError) => {
      if (active) setError(subscriptionError.message || 'Live Staff updates are unavailable.')
    }).then((stop) => {
      if (active) unsubscribe = stop
      else stop()
    }).catch((subscriptionError) => {
      if (active) setError(subscriptionError instanceof Error ? subscriptionError.message : 'Live Staff updates are unavailable.')
    })

    return () => {
      active = false
      unsubscribe()
    }
  }, [orderId, role])

  const stepByDepartment = new Map(steps.map((step) => [step.department.trim().toLowerCase(), step]))
  const routeDepartments = (form.assignedDepartments || []).length
    ? form.assignedDepartments
    : steps.map((step) => step.department)
  if (!orderId) return null
  return <section className="department-progress-view">
    <div><p className="eyebrow">DEPARTMENT ROUTE</p><h3>Production progress</h3></div>
    {loading && <p role="status">Loading the latest Staff updates…</p>}
    {error && <p role="alert">Could not load Staff updates: {error}</p>}
    {!loading && !routeDepartments.length && <p className="muted">No department route assigned to this Job Order yet.</p>}
    {routeDepartments.length > 0 && <div className="department-progress-list">{routeDepartments.map((department, index) => {
      const step = stepByDepartment.get(department.trim().toLowerCase())
      const legacyCompleted = (form.completedDepartments || []).includes(department)
      const completed = step ? step.status === 'Completed' : legacyCompleted
      const isCurrent = step
        ? ['Pending', 'In Progress', 'Needs Redo'].includes(step.status)
        : form.currentDepartment === department
      const statusLabel = step
        ? ({ Locked: 'Upcoming step', Pending: 'Waiting to start', 'In Progress': 'In progress', Completed: 'Served', 'Needs Redo': 'Sent back for redo' })[step.status] || step.status
        : completed ? 'Served' : isCurrent ? 'Waiting to start' : 'Upcoming step'
      const images = step
        ? step.proofs.map((proof) => proof.signedUrl)
        : (form.departmentProofs || {})[department] || []
      const startedAt = step ? parseTimestamp(step.started_at) : 0
      const completedAt = step ? parseTimestamp(step.completed_at || step.updated_at) : 0
      const assignee = step?.handledStaffName || step?.assignedStaffName || ''
      let detail = ''
      if (step?.status === 'In Progress') {
        detail = [
          assignee,
          startedAt ? `started ${formatTimeAgo(step.started_at, now)}` : '',
          startedAt ? `${formatDuration(now - startedAt)} elapsed` : '',
        ].filter(Boolean).join(' · ')
      } else if (step?.status === 'Completed') {
        detail = [
          assignee,
          completedAt ? `completed ${formatTimeAgo(step.completed_at || step.updated_at, now)}` : '',
          startedAt && completedAt ? `in ${formatDuration(completedAt - startedAt)}` : '',
        ].filter(Boolean).join(' · ')
      } else if (step?.status === 'Needs Redo') {
        detail = [assignee, 'needs another pass'].filter(Boolean).join(' · ')
      } else if (step?.status === 'Pending') {
        detail = assignee ? `${assignee} · assigned, not started` : 'Waiting for staff to start'
      }

      return <article className={`department-progress-card ${completed ? 'is-completed' : isCurrent ? 'is-current' : ''} ${step?.status === 'Needs Redo' ? 'is-redo' : ''}`} key={department}>
        <span className="department-progress-check" aria-hidden="true">{completed ? '✓' : '●'}</span>
        <div>
          <strong>{department}</strong>
          <div className="department-progress-meta">
            <small>{statusLabel}</small>
            {images.length > 0 && <a className="department-progress-view-link" href="#proof-images" onClick={(event) => { event.preventDefault(); setProofStep({ department, images }) }}>View photos ({images.length})</a>}
          </div>
          {detail && <small className="department-progress-timing">{detail}</small>}
        </div>
      </article>
    })}</div>}
    {proofStep && <DepartmentProofModal department={proofStep.department} images={proofStep.images} onClose={() => setProofStep(null)} />}
    {(role === 'admin' || role === 'secretary') && <section className="department-progress-history">
      <header><h3>Assignment history</h3><p>Assignment changes with each department step’s current status.</p></header>
      {historyError && <p className="department-progress-history-error" role="alert">{historyError}</p>}
      {!historyError && loading && <p role="status">Loading assignment history…</p>}
      {!historyError && !loading && assignmentHistory.length > 0
        ? <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Step</th><th>Department</th><th>Previous staff</th><th>New staff</th><th>Current status</th><th>Changed at</th></tr></thead>
          <tbody>{assignmentHistory.map((entry) => {
            const currentStep = steps.find((step) => step.id === entry.order_step_id)
            const previousStep = currentStep ? steps.reduce((previous, step) => (
              step.sequence < currentStep.sequence && (!previous || step.sequence > previous.sequence) ? step : previous
            ), null) : null
            const previousStaffName = entry.previous_staff_name
              || (previousStep?.status === 'Completed' ? previousStep.handledStaffName : '')
            return <tr key={entry.id}>
              <td>{entry.order_number || orderId}</td>
              <td>{entry.department_name}</td>
              <td>{previousStaffName || '—'}</td>
              <td>{entry.new_staff_name || 'Unassigned'}</td>
              <td>{currentStep?.status || entry.current_status || '—'}</td>
              <td>{new Date(entry.changed_at).toLocaleString()}</td>
            </tr>
          })}</tbody>
        </table></div>
        : !historyError && !loading && <p className="muted">No assignment history has been recorded for this Job Order yet. Legacy assignments cannot be reconstructed if they were not logged.</p>}
    </section>}
  </section>
}

function useChartVisibility() {
  const chartRef = useRef(null)
  const [isVisible, setIsVisible] = useState(false)

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return undefined
    if (!('IntersectionObserver' in window)) {
      setIsVisible(true)
      return undefined
    }

    const observer = new IntersectionObserver(([entry]) => {
      setIsVisible(entry.isIntersecting)
    }, { threshold: 0.2 })
    observer.observe(chart)
    return () => observer.disconnect()
  }, [])

  return [chartRef, isVisible]
}

function useCountUp(target, isActive) {
  const [count, setCount] = useState(0)

  useEffect(() => {
    if (!isActive) {
      setCount(0)
      return undefined
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setCount(target)
      return undefined
    }

    let frame
    const start = performance.now() + 400
    const update = (now) => {
      const progress = Math.max(0, Math.min((now - start) / 800, 1))
      const eased = 1 - (1 - progress) ** 3
      setCount(Math.round(target * eased))
      if (progress < 1) frame = requestAnimationFrame(update)
    }
    frame = requestAnimationFrame(update)
    return () => cancelAnimationFrame(frame)
  }, [target, isActive])

  return count
}

function TrendChart({ orders }) {
  const [chartRef, isVisible] = useChartVisibility()
  const activeOrders = orders.filter((order) => !order.isDraft)
  const days = Array.from({ length: 7 }, (_, index) => {
    return dateAfterDays(index - 6)
  })
  const points = days.map((date) => activeOrders.filter((order) => order.createdAt === date).length)
  const max = Math.max(4, ...points)
  const coords = points.map((value, index) => `${28 + index * 49},${116 - (value / max) * 86}`).join(' ')
  return (
    <div ref={chartRef} className={`chart-area chart-animation ${isVisible ? 'is-visible' : ''}`}>
      <div className="chart-key"><span><i className="key-dot key-orders" />Orders</span><span className="chart-total">{activeOrders.length} total</span></div>
      <svg className="line-chart" viewBox="0 0 350 140" role="img" aria-label="Non-draft orders created in the last seven days">
        <line x1="20" y1="116" x2="334" y2="116" className="chart-axis" />
        <line x1="20" y1="72" x2="334" y2="72" className="chart-gridline" />
        <line x1="20" y1="28" x2="334" y2="28" className="chart-gridline" />
        <polyline points={coords} className="chart-line" />
        {points.map((value, index) => <circle key={days[index]} cx={28 + index * 49} cy={116 - (value / max) * 86} r="4" className="chart-point"><title>{value} orders</title></circle>)}
      </svg>
      <div className="chart-labels">{days.map((date) => <span key={date}>{new Intl.DateTimeFormat('en', { weekday: 'short' }).format(new Date(`${date}T00:00:00`))}</span>)}</div>
    </div>
  )
}

function StatusChart({ orders }) {
  const [chartRef, isVisible] = useChartVisibility()
  const chartStatuses = ORDER_STATUSES
  const colors = ['#d99b24', '#56906d', '#3785d6', '#805ad5', '#d7853a', '#31936b', '#89949f', '#c74748']
  const counts = chartStatuses.map((status) => orders.filter((order) => order.status === status && !order.isDraft).length)
  const total = counts.reduce((sum, count) => sum + count, 0)
  const animatedTotal = useCountUp(total, isVisible)
  const denominator = Math.max(1, total)
  const circumference = 2 * Math.PI * 42
  let offset = 0
  return (
    <div ref={chartRef} className={`status-chart-wrap chart-animation ${isVisible ? 'is-visible' : ''}`}>
      <svg className="donut-chart" viewBox="0 0 120 120" role="img" aria-label="Non-draft order counts by status">
        <circle cx="60" cy="60" r="42" className="donut-track" />
        {counts.map((count, index) => {
          const length = (count / denominator) * circumference
          const circle = <circle key={chartStatuses[index]} className="donut-segment" cx="60" cy="60" r="42" fill="none" stroke={colors[index]} strokeWidth="13" style={{ '--segment-length': length, '--segment-gap': circumference - length, '--segment-circumference': circumference }} strokeDashoffset={-offset} transform="rotate(-90 60 60)" />
          offset += length
          return circle
        })}
        <text x="60" y="57" className="donut-number">{animatedTotal}</text>
        <text x="60" y="73" className="donut-caption">orders</text>
      </svg>
      <div className="chart-legend">{chartStatuses.map((status, index) => <span key={status}><i className={`legend-${index}`} />{status}<b>{counts[index]}</b></span>)}</div>
    </div>
  )
}

function RevenueChart({ orders }) {
  const [chartRef, isVisible] = useChartVisibility()
  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date()
    date.setMonth(date.getMonth() - (5 - index), 1)
    return date
  })
  const values = months.map((month) => orders.reduce((sum, order) => {
    const monthlyPayments = (order.paymentHistory || []).filter((payment) => {
      const paymentDate = new Date(`${payment.date}T00:00:00`)
      return paymentDate.getMonth() === month.getMonth() && paymentDate.getFullYear() === month.getFullYear()
    })
    return sum + monthlyPayments.reduce((paymentTotal, payment) => paymentTotal + Number(payment.amount || 0), 0)
  }, 0))
  const max = Math.max(1, ...values)
  return <svg ref={chartRef} className={`revenue-chart chart-animation ${isVisible ? 'is-visible' : ''}`} viewBox="0 0 360 170" role="img" aria-label="Recorded payments by payment date for the last six months">
    {values.map((value, index) => {
      const barHeight = Math.max(4, (value / max) * 105)
      const x = 26 + index * 54
      const displayValue = value >= 1000 ? `${Math.round(value / 1000)}k` : String(Math.round(value))
      return <g key={months[index].toISOString()}><title>{formatMoney(value)} collected</title><text x={x + 12} y="18" className="revenue-value">{displayValue}</text><rect x={x} y={28 + 105 - barHeight} width="24" height={barHeight} rx="5" className="revenue-bar" /><text x={x + 12} y="155" className="revenue-month">{new Intl.DateTimeFormat('en', { month: 'short' }).format(months[index])}</text></g>
    })}
  </svg>
}

function LegacyDashboardPage({ workspace, onFilter, onOpenOrder, onNewOrder, onMoveStatus }) {
  const { orders, customers, staff, activity } = workspace
  const today = todayISO()
  const thisMonth = today.slice(0, 7)
  const pending = orders.filter((order) => ['New', 'Confirmed'].includes(order.status) && !order.isDraft).length
  const inProgress = orders.filter((order) => ['In Progress', 'Quality Check', 'Ready for Delivery'].includes(order.status)).length
  const overdue = orders.filter(isOverdue).length
  const metrics = [
    ['Total Orders', orders.length, 'Across all job stages', '▤', 'green', 'all'],
    ['New / Pending', pending, 'Awaiting confirmation', '◷', 'amber', 'pending'],
    ['In Progress', inProgress, 'Being worked on', '↗', 'blue', 'progress'],
    ['Served Today', completedToday, 'Ready for hand-off', '✓', 'green', 'completedToday'],
    ['Overdue', overdue, 'Needs immediate attention', '!', 'red', 'overdue'],
  ]
  const attention = orders.filter((order) => isOverdue(order) || order.dueDate === today || !order.assignedTo)
  const sortedAttention = [...attention].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 5)
  const recentOrders = [...orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 7)
  const upcoming = [...orders].filter((order) => order.status !== 'Completed' && order.status !== 'Cancelled').sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 5)
  const staffById = Object.fromEntries(staff.map((person) => [person.id, person]))
  const customerById = Object.fromEntries(customers.map((customer) => [customer.id, customer]))

  return (
    <div className="dashboard-page">
      <div className="welcome-row"><div><p className="eyebrow">OVERVIEW</p><h1>Good morning, Secretary</h1><p className="muted">Here’s what’s happening with your job orders today.</p></div><button className="button button-primary" onClick={onNewOrder}><span>＋</span> Create order</button></div>
      <div className="metric-grid">
        {metrics.map(([title, value, note, icon, tone, filter]) => <MetricCard key={title} title={title} value={value} note={note} icon={icon} tone={tone} active={false} onClick={() => onFilter(filter)} />)}
      </div>
      <section className="dashboard-section">
        <div className="section-heading"><div><p className="eyebrow">WORKFLOW</p><h2>Order pipeline</h2></div><button className="button button-quiet" onClick={() => onFilter('all')}>View all orders <span>→</span></button></div>
        <div className="kanban">
          {PIPELINE.map((status) => {
            const cards = orders.filter((order) => order.status === status && !order.isDraft)
            return <div className="kanban-column" key={status} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData('text/order-id'); if (id) onMoveStatus(id, status) }}>
              <div className="kanban-heading"><span><i className={`stage-dot stage-${status.toLowerCase().replaceAll(' ', '-')}`} />{status}</span><b>{cards.length}</b></div>
              <div className="kanban-cards">
                {cards.slice(0, 4).map((order) => {
                  const person = staffById[order.assignedTo]
                  return <article className="kanban-card" key={order.id} draggable onDragStart={(event) => event.dataTransfer.setData('text/order-id', order.id)} onClick={() => onOpenOrder(order)}>
                    <div className="kanban-card-top"><b>{order.number}</b><span className={`priority priority-${order.priority.toLowerCase()}`}>{order.priority}</span></div>
                    <strong>{order.service}</strong><span className="kanban-customer">{order.customerName}</span>
                    <div className="kanban-card-foot"><span className={isOverdue(order) ? 'text-danger' : ''}>Due {formatDate(order.dueDate)}</span>{person ? <Avatar name={person.name} color={person.color} /> : <span className="unassigned">Unassigned</span>}</div>
                  </article>
                })}
                {!cards.length && <span className="column-empty">No orders here</span>}
                {cards.length > 4 && <button className="more-orders" onClick={() => onFilter(status)}>+ {cards.length - 4} more</button>}
              </div>
            </div>
          })}
        </div>
      </section>
      <div className="dashboard-grid">
        <section className="surface-card chart-card"><div className="section-heading"><div><p className="eyebrow">ACTIVITY</p><h2>Orders over time</h2></div><span className="select-label">Last 7 days</span></div><TrendChart orders={orders} /></section>
        <section className="surface-card chart-card"><div className="section-heading"><div><p className="eyebrow">BREAKDOWN</p><h2>Orders by status</h2></div></div><StatusChart orders={orders} /></section>

        <section className="surface-card attention-card"><div className="section-heading"><div><p className="eyebrow">PRIORITIES</p><h2>Needs attention</h2></div><span className="attention-count">{attention.length}</span></div>
          <div className="attention-list">{sortedAttention.map((order) => <button className="attention-item" key={order.id} onClick={() => onOpenOrder(order)}><span className={`attention-mark ${isOverdue(order) ? 'mark-red' : order.dueDate === today ? 'mark-amber' : !order.assignedTo ? 'mark-blue' : 'mark-gray'}`}>{isOverdue(order) ? '!' : order.dueDate === today ? '◷' : !order.assignedTo ? '↗' : '₱'}</span><span className="attention-copy"><strong>{isOverdue(order) ? 'Overdue order' : order.dueDate === today ? 'Due today' : !order.assignedTo ? 'Unassigned order' : 'Payment due'}</strong><small>{order.number} · {order.customerName}</small></span><span className="attention-right">{formatDate(order.dueDate)}</span></button>)}
            {!sortedAttention.length && <EmptyState title="All caught up" message="Nothing needs attention right now." />}
          </div>
        </section>
        <section className="surface-card recent-card"><div className="section-heading"><div><p className="eyebrow">LATEST ACTIVITY</p><h2>Recent orders</h2></div><button className="button button-quiet" onClick={() => onFilter('all')}>All orders →</button></div>
          <div className="table-scroll"><table className="data-table"><thead><tr><th>Order</th><th>Customer</th><th>Service</th><th>Due</th><th>Assigned</th><th>Status</th><th>Payment</th><th /></tr></thead><tbody>
            {recentOrders.map((order) => <tr key={order.id}><td><button className="link-button" onClick={() => onOpenOrder(order)}>{order.number}</button><small>{formatDate(order.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })}</small></td><td>{customerById[order.customerId]?.name || order.customerName}</td><td>{order.service}</td><td className={isOverdue(order) ? 'text-danger' : ''}>{formatDate(order.dueDate)}</td><td>{staffById[order.assignedTo]?.name || <span className="muted">Unassigned</span>}</td><td><StatusBadge order={order} /></td><td><span className={`payment-pill payment-${order.paymentStatus.toLowerCase()}`}>{order.paymentStatus}</span></td><td><button className="icon-button" aria-label={`View ${order.number}`} onClick={() => onOpenOrder(order)}>⋯</button></td></tr>)}
          </tbody></table></div>
        </section>
        <section className="surface-card schedule-card"><div className="section-heading"><div><p className="eyebrow">UP NEXT</p><h2>Upcoming deadlines</h2></div><span className="today-label">{formatDate(today)}</span></div>
          <div className="deadline-list">{upcoming.map((order) => <button className="deadline-item" key={order.id} onClick={() => onOpenOrder(order)}><span className="deadline-date"><b>{new Date(`${order.dueDate}T00:00:00`).getDate()}</b><small>{new Intl.DateTimeFormat('en', { month: 'short' }).format(new Date(`${order.dueDate}T00:00:00`))}</small></span><span className="deadline-copy"><strong>{order.service}</strong><small>{order.number} · {order.customerName}</small></span><StatusBadge order={order} /></button>)}</div>
        </section>
        <section className="surface-card activity-card"><div className="section-heading"><div><p className="eyebrow">AUDIT TRAIL</p><h2>Recent activity</h2></div><button className="button button-quiet" onClick={() => onFilter('all')}>See orders →</button></div>
          <div className="activity-feed">{activity.slice(0, 5).map((event) => <div className="activity-item" key={event.id}><span className="activity-marker" /><p>{event.message}<small>{formatDate(event.date, { month: 'short', day: 'numeric', year: 'numeric' })}</small></p></div>)}</div>
        </section>
      </div>
    </div>
  )
}

function DashboardPage({ workspace, onFilter, onOpenOrder, onNewOrder, onMoveStatus, loading, error }) {
  const { orders, customers, staff, activity } = workspace
  const [attentionView, setAttentionView] = useState('overdue')
  const today = todayISO()
  const thisMonth = today.slice(0, 7)
  const pending = orders.filter((order) => ['New', 'Confirmed'].includes(order.status) && !order.isDraft).length
  const openOrders = orders.filter((order) => !['Completed', 'Cancelled'].includes(order.status) && !order.isDraft)
  const overdueOrders = orders.filter((order) => !order.isDraft && isOverdue(order))
  const dueSoonOrders = orders.filter((order) => !order.isDraft && !['Completed', 'Cancelled'].includes(order.status) && !isOverdue(order) && order.dueDate >= today && order.dueDate <= dateAfterDays(7))
  const overviewMetrics = [
    ['Open Orders', openOrders.length, 'Active work orders', 'orders', 'green', 'open'],
    ['Pending', pending, 'Awaiting confirmation', 'pending', 'amber', 'pending'],
    ['Overdue', overdueOrders.length, 'Needs immediate attention', 'overdue', 'red', 'overdue'],
    ['Due Soon', dueSoonOrders.length, 'Due within 7 days', 'dueSoon', 'blue', 'dueSoon'],
  ]
  const attentionOrders = attentionView === 'overdue' ? overdueOrders : dueSoonOrders
  const recentOrders = orders.filter((order) => !order.isDraft).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const staffById = Object.fromEntries(staff.map((person) => [person.id, person]))
  const customerById = Object.fromEntries(customers.map((customer) => [customer.id, customer]))

  return <div className="dashboard-page dashboard-page-balanced">
    <div className="welcome-row"><div><p className="eyebrow">OVERVIEW</p><h1>Good morning, Secretary</h1><p className="muted">Here’s what’s happening with your job orders today.</p></div></div>
    {loading && <p className="muted" role="status">Loading dashboard data…</p>}
    {error && <p className="dashboard-load-error" role="alert">Unable to load dashboard data: {error}</p>}
    <section className="kpi-strip" aria-label="Dashboard overview">
      <div className="overview-metrics">
        {overviewMetrics.map(([title, value, note, icon, tone, filter]) => <MetricCard key={title} title={title} value={value} note={note} icon={icon} tone={tone} active={false} onClick={() => onFilter(filter)} />)}
      </div>

    </section>
    <section className="primary-workspace-grid"><section className="dashboard-section pipeline-workspace"><div className="section-heading"><div><p className="eyebrow">WORKFLOW</p><h2>Order pipeline</h2><p className="muted pipeline-scroll-hint">Scroll horizontally to see all stages.</p></div><button className="button button-quiet" onClick={() => onFilter('all')}>View all orders</button></div><div className="kanban">{PIPELINE.map((status) => { const cards = orders.filter((order) => order.status === status && !order.isDraft); return <div className="kanban-column" key={status} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData('text/order-id'); if (id) onMoveStatus(id, status) }}><div className="kanban-heading"><span><i className={`stage-dot stage-${status.toLowerCase().replaceAll(' ', '-')}`} />{status}</span><b>{cards.length}</b></div><div className="kanban-cards">{cards.slice(0, 4).map((order) => { const person = staffById[order.assignedTo]; return <article className="kanban-card" key={order.id} draggable onDragStart={(event) => event.dataTransfer.setData('text/order-id', order.id)} onClick={() => onOpenOrder(order)}><div className="kanban-card-top"><b>{order.number}</b><span className={`priority priority-${order.priority.toLowerCase()}`}>{order.priority}</span></div><strong>{order.service}</strong><span className="kanban-customer">{order.customerName}</span><div className="kanban-card-foot"><span className={isOverdue(order) ? 'text-danger' : ''}>Due {formatDate(order.dueDate)}</span>{person ? <Avatar name={person.name} color={person.color} /> : <span className="unassigned">Unassigned</span>}</div></article> })}{!cards.length && <span className="column-empty">No orders here</span>}{cards.length > 4 && <button className="more-orders" onClick={() => onFilter(status)}>+ {cards.length - 4} more</button>}</div></div> })}</div></section><aside className="surface-card attention-card attention-workspace"><div className="section-heading"><div><p className="eyebrow">PRIORITIES</p><h2>Needs attention</h2></div><span className="attention-count">{attentionOrders.length}</span></div><div className="attention-tabs" role="tablist" aria-label="Attention filters"><button className={attentionView === 'overdue' ? 'is-active' : ''} onClick={() => setAttentionView('overdue')} role="tab" aria-selected={attentionView === 'overdue'}>Overdue <b>{overdueOrders.length}</b></button><button className={attentionView === 'soon' ? 'is-active' : ''} onClick={() => setAttentionView('soon')} role="tab" aria-selected={attentionView === 'soon'}>Due soon <b>{dueSoonOrders.length}</b></button></div><div className="attention-list">{attentionOrders.slice(0, 6).map((order) => <button className="attention-item" key={order.id} onClick={() => onOpenOrder(order)}><span className={`attention-mark ${attentionView === 'overdue' ? 'mark-red' : 'mark-amber'}`} aria-hidden="true">{attentionView === 'overdue' ? <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16h.01" /></svg> : <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>}</span><span className="attention-copy"><strong>{attentionView === 'overdue' ? 'Overdue order' : 'Due soon'}</strong><small>{order.number} · {order.customerName}</small></span><span className="attention-right">{formatDate(order.dueDate)}<b>{order.service}</b></span></button>)}{!attentionOrders.length && <EmptyState title={attentionView === 'overdue' ? 'No overdue orders' : 'No upcoming deadlines'} message="You are all caught up." />}</div></aside></section>
    <DashboardAnalytics orders={orders} onStatus={onFilter} loading={loading} error={error} />
    <section className="surface-card recent-audit-card"><div className="section-heading"><div><p className="eyebrow">RECORDS</p><h2>Recent orders & activity</h2></div><button className="button button-quiet" onClick={() => onFilter('all')}>View all orders</button></div><div className="recent-audit-grid"><div className="recent-orders-pane"><h3>Recent orders</h3><div className="table-scroll"><table className="data-table"><thead><tr><th>Order</th><th>Customer</th><th>Due date</th><th>Assigned</th><th>Status</th></tr></thead><tbody>{recentOrders.slice(0, 5).map((order) => <tr key={order.id}><td><button className="link-button" onClick={() => onOpenOrder(order)}>{order.number}</button><small>{formatDate(order.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })}</small></td><td>{customerById[order.customerId]?.name || order.customerName}</td><td className={isOverdue(order) ? 'text-danger' : ''}>{formatDate(order.dueDate)}</td><td>{staffById[order.assignedTo]?.name || <span className="muted">Unassigned</span>}</td><td><StatusBadge order={order} /></td></tr>)}</tbody></table></div></div><div className="audit-pane"><h3>Recent activity</h3><div className="activity-feed">{activity.slice(0, 4).map((event) => <div className="activity-item" key={event.id}><span className="activity-marker" /><p>{event.message}<small>{formatDate(event.date, { month: 'short', day: 'numeric', year: 'numeric' })}</small></p></div>)}</div></div></div></section>
  </div>
}

function DashboardWorkspace({ workspace, onFilter, onOpenOrder, onMoveStatus, onAssign }) {
  const { orders, staff, activity } = workspace
  const [filter, setFilter] = useState('all')
  const today = todayISO()
  const openOrders = orders.filter((order) => !['Completed', 'Cancelled'].includes(order.status) && !order.isDraft)
  const overdue = orders.filter(isOverdue)
  const unassigned = openOrders.filter((order) => !order.assignedTo)
  const stageCounts = Object.fromEntries(PIPELINE.map((stage) => [stage, orders.filter((order) => order.status === stage).length]))
  const pending = orders.filter((order) => ['New', 'Confirmed'].includes(order.status)).length
  const inProgress = orders.filter((order) => order.status === 'In Progress').length
  const ready = orders.filter((order) => order.status === 'Ready for Delivery').length
  const completedToday = orders.filter((order) => order.status === 'Completed' && order.completedAt === today).length
  const tabs = [
    ['all', 'All Active', openOrders.length], ['overdue', 'Overdue', overdue.length], ['unassigned', 'Unassigned', unassigned.length],
    ...PIPELINE.map((stage) => [stage, stage, stageCounts[stage]]),
  ]
  const visible = orders.filter((order) => {
    if (filter === 'all') return !['Completed', 'Cancelled'].includes(order.status) && !order.isDraft
    if (filter === 'overdue') return isOverdue(order)
    if (filter === 'unassigned') return !order.assignedTo && !['Completed', 'Cancelled'].includes(order.status)
    return order.status === filter
  }).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const nextStage = { New: 'Confirmed', Confirmed: 'In Progress', 'In Progress': 'Quality Check', 'Quality Check': 'Ready for Delivery', 'Ready for Delivery': 'Completed' }
  const actionLabel = (status) => ({ New: 'Confirm', Confirmed: 'Start work', 'In Progress': 'Move to QC', 'Quality Check': 'Mark ready', 'Ready for Delivery': 'Mark delivered' }[status] || 'View')

  return <div className="dashboard-page dashboard-workspace-page">
    <div className="welcome-row"><div><p className="eyebrow">OVERVIEW</p><h1>Good morning, Secretary</h1><p className="muted">Here’s what’s happening with your job orders today.</p></div></div>
    <section className="dashboard-kpi-grid" aria-label="Daily job order summary">
      <MetricCard title="Needs attention" value={`${overdue.length} Overdue`} note={`${openOrders.filter((order) => order.dueDate >= today && order.dueDate <= dateAfterDays(7)).length} due within 7 days`} icon="!" tone="red" onClick={() => setFilter('overdue')} />
      <MetricCard title="Active job orders" value={`${openOrders.length} Active`} note={`${pending} New/Pending · ${inProgress} In Progress`} icon="□" tone="green" onClick={() => setFilter('all')} />
      <MetricCard title="Ready & completed" value={`${ready} Ready`} note={`${ready} Ready for Delivery · ${completedToday} Completed today`} icon="✓" tone="blue" onClick={() => setFilter('Ready for Delivery')} />

    </section>
    <section className="surface-card order-workspace">
      <div className="section-heading"><div><p className="eyebrow">DAILY WORKSPACE</p><h2>Order management</h2></div><button className="button button-quiet" onClick={() => onFilter('all')}>Open all orders</button></div>
      <div className="workspace-tabs" role="tablist" aria-label="Order filters">{tabs.map(([key, label, count]) => <button key={key} className={`${filter === key ? 'is-active' : ''} ${key === 'overdue' ? 'is-overdue' : ''} ${key === 'unassigned' ? 'is-unassigned' : ''}`} onClick={() => setFilter(key)} role="tab" aria-selected={filter === key}>{label}<b>{count}</b></button>)}</div>
      <div className="stage-stepper" aria-label="Order stage summary">{PIPELINE.map((stage, index) => <button key={stage} className={filter === stage ? 'is-active' : ''} onClick={() => setFilter(stage)}><span>{stage === 'Ready for Delivery' ? 'Ready' : stage}</span><b>{stageCounts[stage]}</b>{index < PIPELINE.length - 1 && <i aria-hidden="true" />}</button>)}</div>
      <div className="table-scroll workspace-table"><table className="data-table"><thead><tr><th>Order ID & date</th><th>Customer & service</th><th>Priority</th><th>Due date</th><th>Assigned staff</th><th>Stage</th><th>Payment</th><th>Quick action</th></tr></thead><tbody>{visible.map((order) => { const next = nextStage[order.status]; const assigned = staff.find((person) => person.id === order.assignedTo); return <tr className={isOverdue(order) ? 'order-row-overdue' : ''} key={order.id}><td><button className="link-button" onClick={() => onOpenOrder(order)}>{order.number}</button><small>{formatDate(order.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })}</small></td><td><strong>{order.customerName}</strong><small className="workspace-service">{order.service}</small></td><td><span className={`priority priority-${order.priority.toLowerCase()}`}>{order.priority}</span></td><td className={isOverdue(order) ? 'text-danger' : ''}>{formatDate(order.dueDate)}{isOverdue(order) && <span className="overdue-badge">Overdue</span>}</td><td>{assigned ? <span className="staff-inline"><Avatar name={assigned.name} color={assigned.color} />{assigned.name}</span> : <select className="inline-assignment" aria-label={`Assign staff to ${order.number}`} value="" onChange={(event) => { if (event.target.value) onAssign(order.id, event.target.value) }}><option value="">Assign staff…</option>{staff.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select>}</td><td><StatusBadge order={order} /></td><td><span className={`payment-pill payment-${order.paymentStatus.toLowerCase()}`}>{order.paymentStatus}</span></td><td>{next ? <button className="button button-small button-primary" onClick={() => onMoveStatus(order.id, next)}>{actionLabel(order.status)}</button> : <button className="button button-small" onClick={() => onOpenOrder(order)}>View</button>}</td></tr> })}{!visible.length && <tr><td colSpan="8"><EmptyState title="No matching job orders" message="Try another workspace filter." /></td></tr>}</tbody></table></div>
    </section>
    <section className="dashboard-bottom-grid"><details className="surface-card analytics-drawer"><summary>Show Performance Charts</summary><div className="analytics-drawer-grid"><section className="chart-card"><div className="section-heading"><h2>Orders over time</h2><span className="select-label">Last 7 days</span></div><TrendChart orders={orders} /></section><section className="chart-card"><div className="section-heading"><h2>Orders by status</h2></div><StatusChart orders={orders} /></section></div></details><aside className="surface-card dashboard-audit"><div className="section-heading"><div><p className="eyebrow">RECENT ACTIVITY</p><h2>Audit trail</h2></div></div><div className="activity-feed">{activity.slice(0, 6).map((event) => <div className="activity-item" key={event.id}><span className="activity-marker" /><p>{event.message}<small>{formatDate(event.date, { month: 'short', day: 'numeric', year: 'numeric' })}</small></p></div>)}</div></aside></section>
  </div>
}

function OrderOverviewIcon({ type }) {
  const icons = {
    total: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h4" /></>,
    progress: <><circle cx="12" cy="12" r="8" /><path d="M12 7v5l3 2" /></>,
    overdue: <><circle cx="12" cy="12" r="8" /><path d="M12 7v5l3 2M12 17h.01" /></>,
    completed: <><circle cx="12" cy="12" r="8" /><path d="m8.5 12 2.3 2.3 4.8-5" /></>,
  }
  return <span className="order-overview-icon" aria-hidden="true"><svg viewBox="0 0 24 24">{icons[type]}</svg></span>
}

export function IvmscStatusChip({ status }) {
  if (!status) return null
  const toneClass = {
    pending: 'ivmsc-chip--pending',
    bom_in_progress: 'ivmsc-chip--active',
    ready_for_secretary: 'ivmsc-chip--ready',
    sent_to_secretary: 'ivmsc-chip--done',
  }[status.gibo_status] || 'ivmsc-chip--pending'
  const label = {
    pending: 'Awaiting GIBO',
    bom_in_progress: 'BOM in progress',
    ready_for_secretary: 'Ready for review',
    sent_to_secretary: 'Docs ready ✓',
  }[status.gibo_status] || 'Awaiting GIBO'
  return <span className={`ivmsc-chip ${toneClass}`} title="IVMSC production status">{label}</span>
}

export function OrdersPage({ workspace, onOpenOrder, onEditOrder, onCancelOrder, onUpdateOrders, initialSearch = '', showCreateAction = true }) {
  const [query, setQuery] = useState(initialSearch)
  const [statusFilter, setStatusFilter] = useState('All statuses')
  const [paymentFilter, setPaymentFilter] = useState('All payments')
  const [staffFilter, setStaffFilter] = useState('All staff')
  const [customerFilter, setCustomerFilter] = useState('All customers')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [sortBy, setSortBy] = useState('dueDate')
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false)
  const [draftFilters, setDraftFilters] = useState({
    status: 'All statuses', payment: 'All payments', staff: 'All staff', fromDate: '', toDate: '', sortBy: 'dueDate',
  })
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState([])
  const [ivmscStatuses, setIvmscStatuses] = useState(new Map())
  const filterMenuRef = useRef(null)
  const pageSize = 10
  const orderIdsKey = JSON.stringify(workspace.orders.map((order) => order.id).filter(Boolean).sort())
  const [workflowState, setWorkflowState] = useState({ orderIdsKey: '', steps: [] })
  const [activeStaff, setActiveStaff] = useState([])
  const [staffLookupError, setStaffLookupError] = useState('')
  const staffOptions = useMemo(() => {
    const byId = new Map(workspace.staff.map((person) => [person.id, person]))
    activeStaff.forEach((person) => byId.set(person.id, person))
    return [...byId.values()].sort((left, right) => left.name.localeCompare(right.name))
  }, [activeStaff, workspace.staff])
  const stepsByOrderId = useMemo(() => {
    const grouped = new Map()
    if (workflowState.orderIdsKey !== orderIdsKey) return grouped
    workflowState.steps.forEach((step) => grouped.set(step.order_id, [...(grouped.get(step.order_id) || []), step]))
    return grouped
  }, [orderIdsKey, workflowState])
  const filtered = workspace.orders.filter((order) => {
    const searchText = `${order.number} ${order.customerName} ${order.service}`.toLowerCase()
    const assignedToStaff = staffFilter === 'All staff' || order.assignedTo === staffFilter
      || (stepsByOrderId.get(order.id) || []).some((step) => (
        step.assigned_staff_id === staffFilter || step.started_by === staffFilter || step.completed_by === staffFilter
      ))
    return searchText.includes(query.toLowerCase())
      && (statusFilter === 'All statuses' || order.status === statusFilter || (statusFilter === 'Overdue' && isOverdue(order)))
      && (paymentFilter === 'All payments' || order.paymentStatus === paymentFilter)
      && assignedToStaff
      && (customerFilter === 'All customers' || order.customerId === customerFilter)
      && (!fromDate || order.dueDate >= fromDate)
      && (!toDate || order.dueDate <= toDate)
  }).sort((a, b) => compareOrders(a, b, sortBy))
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const pageOrders = filtered.slice((page - 1) * pageSize, page * pageSize)
  const orderOverview = useMemo(() => {
    const orders = workspace.orders.filter((order) => !order.isDraft)
    return {
      total: orders.length,
      inProgress: orders.filter((order) => order.status === 'In Progress').length,
      overdue: orders.filter(isOverdue).length,
      completed: orders.filter((order) => order.status === 'Completed').length,
    }
  }, [workspace.orders])

  useEffect(() => { setPage(1) }, [query, statusFilter, paymentFilter, staffFilter, customerFilter, fromDate, toDate])
  useEffect(() => { setQuery(initialSearch) }, [initialSearch])
  useEffect(() => {
    if (!cloudEnabled() || !supabase) return undefined
    let active = true
    const loadStaff = async () => {
      try {
        const { data, error } = await supabase.from('staff_profiles')
          .select('user_id,display_name,email')
          .eq('is_active', true)
          .order('display_name')
        if (error) throw error
        if (!active) return
        setActiveStaff((data || []).map((person) => ({
          id: person.user_id,
          name: person.display_name || person.email || 'Staff',
        })))
        setStaffLookupError('')
      } catch {
        if (!active) return
        setStaffLookupError('Unable to refresh the staff list.')
      }
    }
    void loadStaff()
    return () => { active = false }
  }, [isFilterMenuOpen])
  useEffect(() => {
    const orderIds = JSON.parse(orderIdsKey)
    let active = true
    let requestId = 0
    let unsubscribe = () => { }
    const refreshWorkflow = async () => {
      const currentRequestId = ++requestId
      try {
        const steps = await fetchSecretaryOrderStepStates(orderIds)
        if (active && currentRequestId === requestId) setWorkflowState({ orderIdsKey, steps })
      } catch {
        if (active && currentRequestId === requestId) {
          setWorkflowState((current) => current.orderIdsKey === orderIdsKey ? current : { orderIdsKey, steps: [] })
        }
      }
    }
    setWorkflowState({ orderIdsKey: '', steps: [] })
    void refreshWorkflow()
    subscribeToSecretaryOrderProgress(() => { void refreshWorkflow() }).then((stop) => {
      if (active) unsubscribe = stop
      else stop()
    }).catch(() => { })
    const refreshOnPageReturn = () => {
      if (document.visibilityState === 'visible') void refreshWorkflow()
    }
    const refreshInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshWorkflow()
    }, 15000)
    document.addEventListener('visibilitychange', refreshOnPageReturn)
    window.addEventListener('focus', refreshOnPageReturn)
    window.addEventListener('pageshow', refreshOnPageReturn)
    return () => {
      active = false
      requestId += 1
      window.clearInterval(refreshInterval)
      document.removeEventListener('visibilitychange', refreshOnPageReturn)
      window.removeEventListener('focus', refreshOnPageReturn)
      window.removeEventListener('pageshow', refreshOnPageReturn)
      unsubscribe()
    }
  }, [orderIdsKey])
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

  // Load IVMSC integration statuses for all non-draft JOs
  useEffect(() => {
    const joNumbers = workspace.orders
      .filter((order) => !order.isDraft && order.number && String(order.number).trim())
      .map((order) => String(order.number).trim())
    if (!joNumbers.length) return undefined
    let active = true
    fetchIvmscStatuses(joNumbers).then((statusMap) => {
      if (active) setIvmscStatuses(statusMap)
    }).catch(() => { })
    const unsubscribe = subscribeToIvmscStatus(() => {
      fetchIvmscStatuses(joNumbers).then((statusMap) => {
        if (active) setIvmscStatuses(statusMap)
      }).catch(() => { })
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [orderIdsKey])

  const openFilterMenu = () => {
    setDraftFilters({ status: statusFilter, payment: paymentFilter, staff: staffFilter, fromDate, toDate, sortBy })
    setIsFilterMenuOpen(true)
  }
  const applyFilters = () => {
    setStatusFilter(draftFilters.status)
    setPaymentFilter(draftFilters.payment)
    setStaffFilter(draftFilters.staff)
    setFromDate(draftFilters.fromDate)
    setToDate(draftFilters.toDate)
    setSortBy(draftFilters.sortBy)
    setIsFilterMenuOpen(false)
  }
  const resetFilters = () => {
    const clearedFilters = { status: 'All statuses', payment: 'All payments', staff: 'All staff', fromDate: '', toDate: '', sortBy: 'dueDate' }
    setDraftFilters(clearedFilters)
    setStatusFilter(clearedFilters.status)
    setPaymentFilter(clearedFilters.payment)
    setStaffFilter(clearedFilters.staff)
    setFromDate(clearedFilters.fromDate)
    setToDate(clearedFilters.toDate)
    setSortBy(clearedFilters.sortBy)
  }

  const toggleOne = (id) => setSelected((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id])
  const cancelOrder = (order) => {
    if (['Completed', 'Cancelled'].includes(order.status) || !window.confirm(`Cancel ${order.number}?`)) return
    const reason = window.prompt('Why is this job order being cancelled?')
    if (!reason?.trim()) return
    onCancelOrder(order, reason.trim())
  }
  return (
    <div className="content-page">
      <PageHeader eyebrow="ORDER MANAGEMENT" title="Job orders" />
      <section className="order-overview-grid" aria-label="Job order overview">
        <article className="order-overview-card total"><OrderOverviewIcon type="total" /><span>Total job orders</span><strong>{orderOverview.total}</strong><small>All recorded orders</small></article>
        <article className="order-overview-card progress"><OrderOverviewIcon type="progress" /><span>In progress</span><strong>{orderOverview.inProgress}</strong><small>Currently in production</small></article>
        <article className="order-overview-card attention"><OrderOverviewIcon type="overdue" /><span>Overdue</span><strong>{orderOverview.overdue}</strong><small>Past their due date</small></article>
        <article className="order-overview-card completed"><OrderOverviewIcon type="completed" /><span>Served</span><strong>{orderOverview.completed}</strong><small>Finished job orders</small></article>
      </section>
      <section className="surface-card orders-page-card">
        <div className={`filter-toolbar orders-filter-toolbar ${showCreateAction ? 'has-create-action' : ''}`}>
          <label className="search-field"><span>⌕</span><input aria-label="Search job orders" placeholder="Search order, customer or service" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <div className="order-sort-menu" ref={filterMenuRef}>
            <button className="order-sort-trigger" type="button" aria-expanded={isFilterMenuOpen} aria-controls="secretary-order-sort-panel" onClick={() => isFilterMenuOpen ? setIsFilterMenuOpen(false) : openFilterMenu()}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16M7 12h10M10 17h4" /></svg><span>Sort &amp; filter</span><svg className="order-sort-chevron" aria-hidden="true" viewBox="0 0 24 24"><path d="m7 10 5 5 5-5" /></svg></button>
            {isFilterMenuOpen && <div className="order-sort-panel" id="secretary-order-sort-panel">
              <label>Sort by<select aria-label="Sort orders" value={draftFilters.sortBy} onChange={(event) => setDraftFilters((current) => ({ ...current, sortBy: event.target.value }))}><option value="dueDate">Due date</option><option value="createdAt">Created</option><option value="number">Order number</option><option value="status">Status</option></select></label>
              <label>Status<select aria-label="Filter by status" value={draftFilters.status} onChange={(event) => setDraftFilters((current) => ({ ...current, status: event.target.value }))}><option>All statuses</option>{JOB_ORDER_FILTER_STATUSES.map((status) => <option key={status} value={status}>{status === 'Completed' ? 'Served' : status}</option>)}<option>Overdue</option></select></label>
              <label>Payment<select aria-label="Filter by payment" value={draftFilters.payment} onChange={(event) => setDraftFilters((current) => ({ ...current, payment: event.target.value }))}><option>All payments</option><option>Unpaid</option><option>Partial</option><option>Paid</option></select></label>
              <label>Staff<select aria-label="Filter by staff" value={draftFilters.staff} onChange={(event) => setDraftFilters((current) => ({ ...current, staff: event.target.value }))}><option>All staff</option>{staffOptions.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}</select>{staffLookupError && <small role="alert">{staffLookupError}</small>}</label>
              <DateRangePicker fromDate={draftFilters.fromDate} toDate={draftFilters.toDate} formatDate={formatDate} onChange={(nextFromDate, nextToDate) => setDraftFilters((current) => ({ ...current, fromDate: nextFromDate, toDate: nextToDate }))} />
              <div className="order-sort-actions"><button className="button button-quiet" type="button" onClick={resetFilters}>Reset</button><button className="button button-primary" type="button" onClick={applyFilters}>Apply</button></div>
            </div>}
          </div>
          {showCreateAction && <button className="button button-primary orders-create-action" type="button" onClick={() => onEditOrder(null)}>＋ Create order</button>}
        </div>
        <div className="table-scroll">
          <table className="data-table orders-table"><thead><tr><th><input type="checkbox" aria-label="Select all orders on page" checked={pageOrders.length > 0 && pageOrders.every((order) => selected.includes(order.id))} onChange={(event) => setSelected(event.target.checked ? [...new Set([...selected, ...pageOrders.map((order) => order.id)])] : selected.filter((id) => !pageOrders.some((order) => order.id === id)))} /></th><th>Order #</th><th>Customer</th><th>Service / Job</th><th>Created</th><th>Due date</th><th>Current department</th><th>Status</th><th>IVMSC</th><th>Payment</th><th>Total</th><th>Actions</th></tr></thead>
            <tbody>{pageOrders.map((order) => {
              const workflowLoaded = workflowState.orderIdsKey === orderIdsKey
              const steps = workflowLoaded ? (stepsByOrderId.get(order.id) || []) : []
              return <tr key={order.id}>
                <td><input type="checkbox" aria-label={`Select ${order.number}`} checked={selected.includes(order.id)} onChange={() => toggleOne(order.id)} /></td>
                <td><button className="link-button" onClick={() => onOpenOrder(order)}>{order.number}</button></td>
                <td>{order.customerName}</td>
                <td>{order.service}</td>
                <td>{formatDate(order.createdAt)}</td>
                <td className={isOverdue(order) ? 'text-danger' : ''}>{formatDate(order.dueDate)}</td>
                <td>{workflowLoaded ? <CurrentDepartmentProgress order={order} steps={steps} ivmscStatus={ivmscStatuses.get(order.number)} /> : <span className="muted">Loading...</span>}</td>
                <td>{workflowLoaded ? <StatusBadge order={order} workflowStatus={getRouteStatus(order, steps)} /> : <span className="muted">Loading...</span>}</td>
                <td>{ivmscStatuses.has(order.number) && <IvmscStatusChip status={ivmscStatuses.get(order.number)} />}</td>
                <td><span className={`payment-pill payment-${order.paymentStatus.toLowerCase()}`}>{order.paymentStatus}</span></td>
                <td>{formatMoney(order.total)}</td>
                <td><OrderActionMenu onView={() => onOpenOrder(order)} onEdit={() => onEditOrder(order)} onCancel={() => cancelOrder(order)} canCancel={!['Completed', 'Cancelled'].includes(order.status)} /></td>
              </tr>
            })}
              {!pageOrders.length && <tr><td colSpan="12"><EmptyState title="No orders match these filters" message="Try clearing some filters or create a new order." /></td></tr>}
            </tbody>
          </table>
        </div>
        <div className="pagination"><span>Showing {filtered.length ? (page - 1) * pageSize + 1 : 0}–{Math.min(page * pageSize, filtered.length)} of {filtered.length}</span><div><button className="button button-small" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>Previous</button><span>Page {page} of {pages}</span><button className="button button-small" disabled={page >= pages} onClick={() => setPage((current) => current + 1)}>Next</button></div></div>
      </section>
    </div>
  )
}

function PageHeader({ eyebrow, title, subtitle, action }) {
  return <div className="page-header"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div>{action}</div>
}

function CustomerPage({ workspace }) {
  const [customerFilter, setCustomerFilter] = useState('All')
  const [customerSearch, setCustomerSearch] = useState('')
  const [selectedCustomerId, setSelectedCustomerId] = useState('')
  const statusFor = (customer) => {
    const orders = workspace.orders.filter((order) => order.customerId === customer.id && !order.isDraft)
    if (!orders.length) return 'Pending'
    if (orders.some((order) => !['Completed', 'Cancelled'].includes(order.status))) return 'Active'
    return 'Done'
  }
  const searchTerm = customerSearch.trim().toLowerCase()
  const visibleCustomers = workspace.customers
    .filter((customer) => customerFilter === 'All' || statusFor(customer) === customerFilter)
    .filter((customer) => !searchTerm
      || String(customer.name || '').toLowerCase().includes(searchTerm)
      || String(customer.email || '').toLowerCase().includes(searchTerm)
      || String(customer.phone || '').toLowerCase().includes(searchTerm))
  const totals = ['All', 'Active', 'Pending', 'Done'].map((status) => [
    status,
    status === 'All' ? workspace.customers.length : workspace.customers.filter((customer) => statusFor(customer) === status).length,
  ])
  const selectedCustomer = workspace.customers.find((customer) => customer.id === selectedCustomerId)

  if (selectedCustomer) {
    return <CustomerDetailPage
      key={selectedCustomer.id}
      customer={selectedCustomer}
      orders={workspace.orders.filter((order) => order.customerId === selectedCustomer.id && !order.isDraft)}
      status={statusFor(selectedCustomer)}
      workspace={workspace}
      onBack={() => setSelectedCustomerId('')}
    />
  }

  return <div className="content-page">
    <PageHeader eyebrow="RELATIONSHIPS" title="Customers" subtitle="Manage customer contacts and their job-order status." action={<span className="count-chip">{workspace.customers.length} customers</span>} />
    <div className="customer-filter-bar" role="tablist" aria-label="Customer status filters">{totals.map(([status, total]) => <button key={status} className={customerFilter === status ? 'is-active' : ''} type="button" role="tab" aria-selected={customerFilter === status} onClick={() => setCustomerFilter(status)}>{status}<b>{total}</b></button>)}</div>
    <label className="customer-search-inline"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></svg><input type="search" placeholder="Search…" value={customerSearch} onChange={(event) => setCustomerSearch(event.target.value)} /></label>
    <div className={`customer-grid customer-profile-grid ${visibleCustomers.length ? '' : 'customer-grid-empty'}`}>{visibleCustomers.map((customer) => {
      const customerOrders = workspace.orders.filter((order) => order.customerId === customer.id && !order.isDraft)
      const status = statusFor(customer)
      return <article className="surface-card customer-card staff-card" key={customer.id}>
        <div className="customer-card-header staff-card-header"><Avatar name={customer.name} /><span className={`customer-status customer-status-${status.toLowerCase()}`}>{status}</span></div>
        <h3>{customer.name}</h3><p>{customer.email || '—'}</p><p>{customer.phone || '—'}</p><small>{customer.address || '—'}</small>
        <div className="customer-card-foot"><span>{customerOrders.length} orders</span><b>{formatMoney(customerOrders.reduce((sum, order) => sum + Number(order.total || 0), 0))}</b></div>
        <button className="button button-small customer-card-open staff-card-open" type="button" onClick={() => setSelectedCustomerId(customer.id)}>View customer</button>
      </article>
    })}{!visibleCustomers.length && <EmptyState title={searchTerm ? 'No customers match your search' : `No ${customerFilter.toLowerCase()} customers`} message={searchTerm ? 'Try a different name, email, or phone number.' : 'Try another customer status.'} />}</div>
  </div>
}

function CustomerDetailPage({ customer, orders, status, workspace, onBack }) {
  const idPrefix = useId()
  const [activeTab, setActiveTab] = useState('info')
  const [showMoreInfo, setShowMoreInfo] = useState(false)
  const [archiveFilter, setArchiveFilter] = useState(() => {
    const value = new URLSearchParams(window.location.search).get('status')
    return ['done', 'cancelled'].includes(value) ? value : 'all'
  })
  const [visibleCount, setVisibleCount] = useState(3)
  const [openOrderId, setOpenOrderId] = useState('')
  const [viewOrder, setViewOrder] = useState(null)
  const rowRefs = useRef(new Map())
  const pendingFocusOrderId = useRef('')

  const activeOrders = orders
    .filter((order) => !['Completed', 'Cancelled'].includes(order.status))
    .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')))
  const archivedOrders = orders
    .filter((order) => ['Completed', 'Cancelled'].includes(order.status))
    .filter((order) => archiveFilter === 'all'
      || (archiveFilter === 'done' && order.status === 'Completed')
      || (archiveFilter === 'cancelled' && order.status === 'Cancelled'))
    .sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')))
  const visibleOrders = activeTab === 'active' ? activeOrders : archivedOrders
  const shownOrders = visibleOrders.slice(0, visibleCount)
  const activeSubtotal = activeOrders.reduce((sum, order) => sum + Number(order.total || 0), 0)
  const archiveCounts = {
    all: orders.filter((order) => ['Completed', 'Cancelled'].includes(order.status)).length,
    done: orders.filter((order) => order.status === 'Completed').length,
    cancelled: orders.filter((order) => order.status === 'Cancelled').length,
  }
  const customerCity = customer.city || String(customer.address || '').split(',').filter(Boolean).pop()?.trim() || ''
  const customerNotes = Array.isArray(customer.notes)
    ? customer.notes.map((note) => typeof note === 'string' ? note : note?.text).filter(Boolean).join('\n')
    : customer.notes
  const tabs = [
    { key: 'info', label: 'Info' },
    { key: 'active', label: 'Active Orders', count: activeOrders.length },
    { key: 'archive', label: 'Archive', count: orders.filter((order) => ['Completed', 'Cancelled'].includes(order.status)).length },
  ]

  useEffect(() => {
    if (!pendingFocusOrderId.current) return
    rowRefs.current.get(pendingFocusOrderId.current)?.focus()
    pendingFocusOrderId.current = ''
  }, [visibleCount])

  const selectTab = (tab) => {
    setActiveTab(tab)
    setVisibleCount(3)
    setOpenOrderId('')
    if (tab === 'archive') {
      const url = new URL(window.location.href)
      url.searchParams.set('status', archiveFilter)
      window.history.replaceState(window.history.state, '', url)
    }
  }
  const selectArchiveFilter = (filter) => {
    setArchiveFilter(filter)
    setVisibleCount(3)
    setOpenOrderId('')
    const url = new URL(window.location.href)
    url.searchParams.set('status', filter)
    window.history.replaceState(window.history.state, '', url)
  }
  const showNextOrders = () => {
    pendingFocusOrderId.current = visibleOrders[visibleCount]?.id || ''
    setVisibleCount((count) => count + 3)
  }
  const lineItemsFor = (order) => {
    const savedItems = Array.isArray(order.lineItems) ? order.lineItems.filter((item) => item?.item || item?.service) : []
    if (savedItems.length) return savedItems
    return order.service ? [{ quantity: order.quantity || 1, unit: order.unit || '', item: order.service, price: order.price }] : []
  }
  const addressValue = customer.address || ''
  const sinceValue = customer.customerSince || customer.createdAt || customer.since || ''
  const readOnlyValue = (value) => value || '—'
  const displayedOrders = activeTab === 'active' ? activeOrders : archivedOrders

  return <><div className="content-page customer-detail-page">
    <PageHeader eyebrow="CUSTOMER RECORD" title={customer.name} subtitle="Customer information and job-order history." action={<button className="button customer-back-button" type="button" onClick={onBack}>← Back to customers</button>} />
    <div className="customer-detail-tabs" role="tablist" aria-label={`${customer.name} details`}>
      {tabs.map((tab) => <button key={tab.key} id={`${idPrefix}-${tab.key}-tab`} className={activeTab === tab.key ? 'is-active' : ''} type="button" role="tab" aria-selected={activeTab === tab.key} aria-controls={`${idPrefix}-${tab.key === 'info' ? 'info' : 'orders'}-panel`} onClick={() => selectTab(tab.key)}>{tab.label}{tab.count !== undefined && <b>{tab.count}</b>}</button>)}
    </div>

    <section className="surface-card customer-info-panel" id={`${idPrefix}-info-panel`} role="tabpanel" aria-labelledby={`${idPrefix}-info-tab`} hidden={activeTab !== 'info'}>
      <header className="customer-section-heading"><div><p className="eyebrow">CUSTOMER PROFILE</p><h2>Information</h2></div></header>
      <dl className="customer-info-grid">
        <div><dt>Status</dt><dd><span className={`customer-status customer-status-${status.toLowerCase()}`}>{status}</span></dd></div>
        <div><dt>Email</dt><dd>{customer.email ? <a href={`mailto:${customer.email}`}>{customer.email}</a> : '—'}</dd></div>
        <div><dt>Phone</dt><dd>{customer.phone ? <a href={`tel:${String(customer.phone).replace(/[^\d+]/g, '')}`}>{customer.phone}</a> : '—'}</dd></div>
        <div><dt>City</dt><dd>{readOnlyValue(customerCity)}</dd></div>
      </dl>
      <button className="button customer-info-toggle" type="button" aria-expanded={showMoreInfo} aria-controls={`${idPrefix}-more-info`} onClick={() => setShowMoreInfo((expanded) => !expanded)}><span>{showMoreInfo ? 'Show less' : 'Show more details'}</span><b aria-hidden="true">{showMoreInfo ? '−' : '+'}</b></button>
      <div id={`${idPrefix}-more-info`} className="customer-info-more" hidden={!showMoreInfo}>
        <div><h3>Full address</h3><p>{readOnlyValue(addressValue)}</p></div>
        <div><h3>Notes</h3><p className="customer-note-value">{readOnlyValue(customerNotes)}</p></div>
        <div><h3>Customer since</h3><p>{sinceValue ? formatDate(String(sinceValue).slice(0, 10), { month: 'long', day: 'numeric', year: 'numeric' }) : '—'}</p></div>
      </div>
    </section>

    <section className="surface-card customer-orders-panel" id={`${idPrefix}-orders-panel`} role="tabpanel" aria-labelledby={`${idPrefix}-${activeTab}-tab`} hidden={activeTab === 'info'}>
      <header className="customer-section-heading customer-orders-heading"><div><p className="eyebrow">ORDER HISTORY</p><h2>{activeTab === 'active' ? 'Active orders' : 'Archived orders'}</h2></div><span>{activeTab === 'active' ? activeOrders.length : archiveCounts[archiveFilter]} {activeTab === 'active' ? 'active' : 'archived'}</span></header>
      {activeTab === 'archive' && <div className="customer-archive-filters" role="group" aria-label="Filter archived orders">{[
        ['all', 'All'], ['done', 'Served'], ['cancelled', 'Cancelled'],
      ].map(([filter, label]) => <button key={filter} type="button" className={archiveFilter === filter ? 'is-active' : ''} aria-pressed={archiveFilter === filter} onClick={() => selectArchiveFilter(filter)}>{label}<b>{archiveCounts[filter]}</b></button>)}</div>}
      {displayedOrders.length ? <div className="customer-order-list">
        {shownOrders.map((order, index) => {
          const isOpen = openOrderId === order.id
          const detailsId = `${idPrefix}-order-${index}`
          const lineItems = lineItemsFor(order)
          const totalQuantity = lineItems.reduce((sum, item) => sum + Math.max(0, Number(item.quantity) || 0), 0)
          return <article className="customer-order-row" key={order.id} ref={(element) => {
            if (element) rowRefs.current.set(order.id, element)
            else rowRefs.current.delete(order.id)
          }} tabIndex={-1}>
            <div className="customer-order-summary">
              <div className="customer-order-identity"><strong className="customer-order-number">{order.number || '—'}</strong><span>{order.createdAt ? formatDate(order.createdAt, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</span></div>
              <StatusBadge order={order} />
              <strong className="customer-order-total">{formatMoney(Number(order.total || 0))}</strong>
              <button className="button button-small" type="button" onClick={() => setViewOrder(order)}>View details</button>
            </div>
            <div id={detailsId} className="customer-order-details" hidden={!isOpen}>
              <p>{lineItems.length} {lineItems.length === 1 ? 'item' : 'items'}</p>
              {lineItems.length ? <ul>{lineItems.map((item, itemIndex) => {
                const quantity = Math.max(0, Number(item.quantity) || 0)
                const unitPrice = Number(item.unitPrice ?? item.price ?? (Number(order.price) || (totalQuantity ? Number(order.total || 0) / totalQuantity : 0)))
                return <li key={`${order.id}-item-${itemIndex}`}><span>{quantity}{item.unit ? ` ${item.unit}` : ''} × {item.item || item.service}</span><strong>{formatMoney(quantity * unitPrice)}</strong></li>
              })}</ul> : <p>No items recorded.</p>}
            </div>
          </article>
        })}
      </div> : <EmptyState title={activeTab === 'active' ? 'No active orders' : 'No archived orders yet'} message="" />}
      <div className="customer-order-list-footer">
        <p aria-live="polite">Showing {shownOrders.length} of {visibleOrders.length} orders</p>
        {visibleOrders.length > 3 && <div>{visibleCount < visibleOrders.length && <button className="button button-small" type="button" onClick={showNextOrders}>View more</button>}{visibleCount > 3 && <button className="button button-small" type="button" onClick={() => { setVisibleCount(3); setOpenOrderId('') }}>View less</button>}</div>}
      </div>
      {activeTab === 'active' && <div className="customer-active-subtotal"><span>Subtotal (all active orders)</span><strong>{formatMoney(activeSubtotal)}</strong></div>}
    </section>
  </div>{viewOrder && <OrderModal order={viewOrder} workspace={workspace} role="secretary" readOnly onClose={() => setViewOrder(null)} onSave={() => { }} onAddCustomer={() => { }} />}</>
}

function CustomerOrderViewModal({ order, customer, onClose }) {
  const lineItems = Array.isArray(order.lineItems) && order.lineItems.length ? order.lineItems : [{ quantity: order.quantity || 1, unit: order.unit || '—', item: order.service || '—', price: order.price || 0 }]
  const material = order.materialPov || {}
  const totalPaid = Number(order.deposit) || 0
  const paymentStatus = getPaymentStatus(order.total, totalPaid)
  return <div className="modal-backdrop customer-order-view-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="order-modal customer-order-view-modal" role="dialog" aria-modal="true" aria-labelledby="customer-order-view-title">
      <header className="modal-header"><div><p className="eyebrow">JOB ORDER DETAILS</p><h2 id="customer-order-view-title">{order.number || 'Job order'}</h2></div><button className="icon-button close-button" type="button" aria-label="Close job order details" onClick={onClose}>×</button></header>
      <div className="customer-order-view-content">
        <section className="view-order-section"><h3>Customer & job</h3><div className="view-order-grid">
          <div><span>Customer name</span><strong>{order.customerName || customer.name || '—'}</strong></div><div><span>Job / service</span><strong>{order.service || '—'}</strong></div>
          <div><span>Phone</span><strong>{order.customerPhone || customer.phone || '—'}</strong></div><div><span>Email</span><strong>{order.customerEmail || customer.email || '—'}</strong></div>
          <div className="view-order-full"><span>Address</span><strong>{order.customerAddress || customer.address || '—'}</strong></div>
          <div className="view-order-full"><span>Description / notes</span><strong>{order.description || 'No description provided.'}</strong></div>
        </div></section>
        <section className="view-order-section"><h3>Items</h3><div className="table-scroll"><table className="data-table view-items-table"><thead><tr><th>Quantity</th><th>Unit</th><th>Item</th></tr></thead><tbody>{lineItems.map((item, index) => <tr key={index}><td>{item.quantity || 0}</td><td>{item.unit || '—'}</td><td>{item.item || item.service || '—'}</td></tr>)}</tbody></table></div></section>
        <section className="view-order-section"><h3>Schedule</h3><div className="view-order-grid">
          <div><span>Due date</span><strong>{order.dueDate ? formatDate(order.dueDate) : '—'}</strong></div><div><span>Priority</span><strong>{order.priority || 'Normal'}</strong></div><div><span>Status</span><strong>{order.status || '—'}</strong></div>
        </div></section>
        <section className="view-order-section order-financial-section"><h3>Material POV · Price & payment</h3>
          <div className="table-scroll"><table className="data-table view-items-table"><thead><tr><th>Quantity</th><th>Unit</th><th>Item</th><th>Unit price</th><th>Amount</th></tr></thead><tbody>{lineItems.map((item, index) => {
            const unitPrice = Number(item.unitPrice ?? item.price ?? order.price ?? 0)
            return <tr key={index}><td>{item.quantity || 0}</td><td>{item.unit || '—'}</td><td>{item.item || item.service || '—'}</td><td>{formatMoney(unitPrice)}</td><td>{formatMoney((Number(item.quantity) || 0) * unitPrice)}</td></tr>
          })}</tbody></table></div>
          <div className="view-order-grid">
            <div><span>Items subtotal</span><strong>{formatMoney(Number(order.price || 0))}</strong></div>
            <div><span>Discount</span><strong>{formatMoney(Number(order.discount || 0))}</strong></div>
            <div><span>VAT amount</span><strong>{order.vatAmount == null ? '—' : formatMoney(order.vatAmount)}</strong></div>
            <div><span>Gross total</span><strong>{formatMoney(Number(order.total || 0))}</strong></div>
            <div><span>Amount paid</span><strong>{formatMoney(totalPaid)}</strong></div>
            <div><span>Balance due</span><strong>{formatMoney(Math.max(0, Number(order.total || 0) - totalPaid))}</strong></div>
            <div><span>Payment status</span><strong>{paymentStatus}</strong></div>
            <div><span>Payment method</span><strong>{order.paymentMethod || '—'}</strong></div>
          </div>
          {material.description && <p className="view-order-description">{material.description}</p>}
          {material.documents?.length ? <div className="view-document-list">{material.documents.map((document) => <span key={document}>{document}</span>)}</div> : null}
        </section>
      </div>
      <footer className="modal-actions"><span className="modal-spacer" /><button className="button button-primary" type="button" onClick={onClose}>Close details</button></footer>
    </section>
  </div>
}

export function StaffPage({ workspace, role = 'secretary' }) {
  const [selectedStaffId, setSelectedStaffId] = useState('')
  const [staffDirectory, setStaffDirectory] = useState({ staff: [], departments: [] })
  const [staffDirectoryError, setStaffDirectoryError] = useState('')
  const [staffDirectoryLoading, setStaffDirectoryLoading] = useState(true)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), MINUTE_MS)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let active = true
    let unsubscribe = () => { }
    let refreshTimer = 0

    const loadDirectory = async () => {
      try {
        const directory = await fetchStaffDirectory()
        if (!active) return
        setStaffDirectory(directory)
        setStaffDirectoryError('')
      } catch (error) {
        if (active) setStaffDirectoryError(error instanceof Error ? error.message : 'Unable to load the staff directory.')
      } finally {
        if (active) setStaffDirectoryLoading(false)
      }
    }

    void loadDirectory()
    subscribeToSecretaryOrderProgress(() => {
      window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => { void loadDirectory() }, 300)
    }, (error) => {
      if (active) setStaffDirectoryError(error.message || 'Live staff updates are unavailable.')
    }).then((stop) => {
      if (active) unsubscribe = stop
      else stop()
    }).catch((error) => {
      if (active) setStaffDirectoryError(error instanceof Error ? error.message : 'Unable to subscribe to live staff updates.')
    })

    return () => {
      active = false
      window.clearTimeout(refreshTimer)
      unsubscribe()
    }
  }, [])

  const departmentById = useMemo(() => new Map(staffDirectory.departments.map((department) => [department.id, department.name.toUpperCase()])), [staffDirectory.departments])
  const activeStaff = useMemo(() => staffDirectory.staff
    .filter((person) => person.is_active)
    .map((person, index) => ({
      id: person.user_id,
      name: person.display_name || person.email,
      role: 'Production staff',
      color: ['#e4f5eb', '#e7f0ff', '#fff0de'][index % 3],
      departments: person.departmentIds.map((departmentId) => departmentById.get(departmentId)).filter(Boolean),
      workload: person.workload || { inProgress: 0, waiting: 0, completedToday: 0, needsRedo: 0, openDepartmentJobs: 0 },
      lastActivity: person.lastActivity || '',
    })), [departmentById, staffDirectory.staff])
  const selectedStaff = activeStaff.find((person) => person.id === selectedStaffId)

  if (selectedStaff) {
    return <StaffDetailPage
      key={selectedStaff.id}
      staff={selectedStaff}
      departments={selectedStaff.departments}
      orders={workspace.orders.filter((order) => !order.isDraft)}
      workspace={workspace}
      role={role}
      onBack={() => setSelectedStaffId('')}
    />
  }

  return <div className="content-page">
    <PageHeader eyebrow="TEAM" title="Staff & assignments" subtitle="Live workload and production steps by team member." action={<span className="count-chip">{activeStaff.length} active staff</span>} />
    {staffDirectoryError && <div className="staff-action-message is-error" role="alert">Unable to load staff assignments: {staffDirectoryError}</div>}
    {staffDirectoryLoading ? <div className="surface-card staff-state-card">Loading staff assignments…</div> : <>
      <div className="staff-grid staff-assignment-grid">{activeStaff.map((person) => {
        const departments = person.departments
        const workload = person.workload
        return <section className="surface-card staff-card staff-assignment-card" key={person.id}>
          <div className="staff-card-header"><Avatar name={person.name} color={person.color} /><span className="customer-status customer-status-active">Active</span></div>
          <h3>{person.name}</h3>
          <p>{person.role}</p>
          <small>{departments.length ? departments.join(' · ') : 'No department assigned'}</small>
          <div className="staff-card-metrics">
            <span><b>{workload.inProgress}</b><small>In progress</small></span>
            <span><b>{workload.waiting}</b><small>Waiting</small></span>
            <span><b>{workload.completedToday}</b><small>Served today</small></span>
            <span className={workload.needsRedo ? 'is-alert' : ''}><b>{workload.needsRedo}</b><small>Redo</small></span>
          </div>
          <p className="staff-card-activity" title={`${workload.openDepartmentJobs} open department ${workload.openDepartmentJobs === 1 ? 'job' : 'jobs'} · ${person.lastActivity ? `last update ${formatTimeAgo(person.lastActivity, now)}` : 'no recent updates'}`}>{workload.openDepartmentJobs} open department {workload.openDepartmentJobs === 1 ? 'job' : 'jobs'} · {person.lastActivity ? `last update ${formatTimeAgo(person.lastActivity, now)}` : 'no recent updates'}</p>
          <button className="button button-small staff-card-open" type="button" onClick={() => setSelectedStaffId(person.id)}>View staff details</button>
        </section>
      })}</div>
    </>}
  </div>
}

function StaffDetailPage({ staff, departments, orders, workspace, role, onBack }) {
  const idPrefix = useId()
  const [activeTab, setActiveTab] = useState('info')
  const [processFilter, setProcessFilter] = useState('Active')
  const [processSearch, setProcessSearch] = useState('')
  const [viewOrder, setViewOrder] = useState(null)
  const orderIdsKey = JSON.stringify(orders.map((order) => order.id).sort())
  const [workflowState, setWorkflowState] = useState({ orderIdsKey: '', steps: [], error: '' })

  useEffect(() => {
    const orderIds = JSON.parse(orderIdsKey)
    let active = true
    let unsubscribe = () => { }

    const refreshWorkflow = async () => {
      try {
        const steps = await fetchSecretaryOrderStepStates(orderIds)
        if (active) setWorkflowState({ orderIdsKey, steps, error: '' })
      } catch (error) {
        if (active) {
          setWorkflowState((current) => ({
            orderIdsKey,
            steps: current.orderIdsKey === orderIdsKey ? current.steps : [],
            error: error instanceof Error ? error.message : 'Unable to load current department assignments.',
          }))
        }
      }
    }

    setWorkflowState({ orderIdsKey, steps: [], error: '' })
    void refreshWorkflow()
    subscribeToSecretaryOrderProgress(() => { void refreshWorkflow() }, (error) => {
      if (active) {
        setWorkflowState((current) => ({
          orderIdsKey,
          steps: current.orderIdsKey === orderIdsKey ? current.steps : [],
          error: error.message || 'Live department assignment updates are unavailable.',
        }))
      }
    }).then((stop) => {
      if (active) unsubscribe = stop
      else stop()
    }).catch((error) => {
      if (active) {
        setWorkflowState((current) => ({
          orderIdsKey,
          steps: current.orderIdsKey === orderIdsKey ? current.steps : [],
          error: error instanceof Error ? error.message : 'Live department assignment updates are unavailable.',
        }))
      }
    })

    return () => {
      active = false
      unsubscribe()
    }
  }, [orderIdsKey])

  const workflowSteps = workflowState.orderIdsKey === orderIdsKey ? workflowState.steps : []
  const orderById = useMemo(() => new Map(orders.map((order) => [order.id, order])), [orders])
  const staffSteps = workflowSteps.filter((step) => (
    step.status !== 'Locked'
    && (step.assigned_staff_id === staff.id || step.started_by === staff.id || step.completed_by === staff.id)
    && orderById.has(step.order_id)
  ))
  const handledOrderCount = new Set(staffSteps.map((step) => step.order_id)).size
  const activeProcessCount = staffSteps.filter((step) => step.status !== 'Completed').length
  const doneProcessCount = staffSteps.filter((step) => step.status === 'Completed').length
  const staffDepartments = [...new Map([
    ...departments,
    ...staffSteps.map((step) => step.department).filter(Boolean),
  ].map((department) => [department.trim().toUpperCase(), department.trim()])).values()].sort((left, right) => {
    const leftOrder = workflowSteps.find((step) => step.department.trim().toUpperCase() === left.trim().toUpperCase())?.departmentSortOrder
    const rightOrder = workflowSteps.find((step) => step.department.trim().toUpperCase() === right.trim().toUpperCase())?.departmentSortOrder
    return (leftOrder ?? Number.MAX_SAFE_INTEGER) - (rightOrder ?? Number.MAX_SAFE_INTEGER) || left.localeCompare(right)
  })
  const tabs = [
    { key: 'info', label: 'Info' },
    ...staffDepartments.map((department) => ({
      key: department,
      label: department,
      count: staffSteps.filter((step) => step.department.trim().toUpperCase() === department.trim().toUpperCase()).length,
    })),
  ]

  return <><div className="content-page customer-detail-page staff-detail-page">
    <PageHeader eyebrow="STAFF PROFILE" title={staff.name} subtitle="Staff information and departmental assignments." action={<button className="button" type="button" onClick={onBack}>← Back to staff</button>} />
    {workflowState.orderIdsKey === orderIdsKey && workflowState.error && <div className="staff-action-message is-error" role="alert">Unable to refresh department assignments: {workflowState.error}</div>}
    <div className="customer-detail-tabs" role="tablist" aria-label={`${staff.name} details`}>
      {tabs.map((tab) => <button key={tab.key} id={`${idPrefix}-${tab.key}-tab`} className={activeTab === tab.key ? 'is-active' : ''} type="button" role="tab" aria-selected={activeTab === tab.key} aria-controls={`${idPrefix}-${tab.key}-panel`} onClick={() => setActiveTab(tab.key)}>{tab.label}{tab.count !== undefined && <b>{tab.count}</b>}</button>)}
    </div>
    <section className="surface-card customer-info-panel" id={`${idPrefix}-info-panel`} role="tabpanel" aria-labelledby={`${idPrefix}-info-tab`} hidden={activeTab !== 'info'}>
      <header className="customer-section-heading"><div><p className="eyebrow">TEAM MEMBER</p><h2>Information</h2></div><span className="staff-active-indicator"><i />Active</span></header>
      <dl className="customer-info-grid">
        <div><dt>Name</dt><dd>{staff.name || '—'}</dd></div>
        <div><dt>Role</dt><dd>{staff.role || '—'}</dd></div>
        <div><dt>Departments</dt><dd>{staffDepartments.join(', ') || '—'}</dd></div>
        <div><dt>Job Orders handled</dt><dd>{handledOrderCount}</dd></div>
        <div><dt>Active processes</dt><dd>{activeProcessCount}</dd></div>
        <div><dt>Done processes</dt><dd>{doneProcessCount}</dd></div>
      </dl>
    </section>
    {staffDepartments.map((department) => {
      const departmentSteps = staffSteps.filter((step) => step.department.trim().toUpperCase() === department.trim().toUpperCase())
      const activeSteps = departmentSteps.filter((step) => step.status !== 'Completed')
      const doneSteps = departmentSteps.filter((step) => step.status === 'Completed')
      const searchTerm = processSearch.trim().toLowerCase()
      const displayedSteps = (processFilter === 'Active' ? activeSteps : doneSteps).filter((step) => {
        if (!searchTerm) return true
        const order = orderById.get(step.order_id)
        return [order?.number, step.order_number, order?.customerName, order?.service]
          .some((value) => String(value || '').toLowerCase().includes(searchTerm))
      })
      const panelId = `${idPrefix}-${department.toLowerCase()}-panel`
      const tabId = `${idPrefix}-${department.toLowerCase()}-tab`
      return <section className="surface-card customer-orders-panel" id={panelId} role="tabpanel" aria-labelledby={tabId} hidden={activeTab !== department} key={department}>
        <header className="customer-section-heading customer-orders-heading"><div><p className="eyebrow">DEPARTMENT</p><h2>{department}</h2></div><span>{departmentSteps.length} {departmentSteps.length === 1 ? 'process' : 'processes'}</span></header>
        <div className="staff-process-toolbar">
          <div className="staff-process-filters" role="group" aria-label={`Filter ${department} processes`}>
            {[
              ['Active', activeSteps.length],
              ['Served', doneSteps.length],
            ].map(([filter, count]) => <button key={filter} type="button" className={processFilter === filter ? 'is-active' : ''} aria-pressed={processFilter === filter} onClick={() => setProcessFilter(filter)}>{filter}<b>{count}</b></button>)}
          </div>
          <label className="search-field staff-process-search">
            <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></svg>
            <input type="search" aria-label={`Search ${department} processes`} placeholder="Search order, customer or service" value={processSearch} onChange={(event) => setProcessSearch(event.target.value)} />
          </label>
        </div>
        {displayedSteps.length ? <div className="staff-process-list">{displayedSteps.map((step) => {
          const order = orderById.get(step.order_id)
          return <article className="staff-process-row" key={step.id}>
            <div className="staff-process-order">
              <strong>{order.number || step.order_number || 'Job Order'}</strong>
              <span>{order.customerName || 'Customer not specified'} · {order.service || 'Service not specified'}</span>
              <small>{order.createdAt ? formatDate(order.createdAt, { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</small>
            </div>
            <span className={`staff-process-status status-${step.status.toLowerCase().replace(/\s+/g, '-')}`}>{step.status === 'Completed' ? 'Served' : step.status}</span>
            <button className="button button-small" type="button" onClick={() => setViewOrder(order)}>View details</button>
          </article>
        })}</div> : searchTerm ? <EmptyState title="No processes match your search" message="Try a different job order, customer, or service." /> : <EmptyState title={`No ${processFilter.toLowerCase()} ${department.toLowerCase()} processes`} message={processFilter === 'Active' ? 'Active department steps assigned to or handled by this staff member will appear here.' : 'Served department steps handled by this staff member will appear here.'} />}
      </section>
    })}
  </div>{viewOrder && <OrderModal order={viewOrder} workspace={workspace} role={role} readOnly onClose={() => setViewOrder(null)} onSave={() => { }} onAddCustomer={() => { }} />}</>
}

function NotificationsPage({ items, readKeys, onOpenOrder, onMarkRead, onMarkAllRead }) {
  const [filter, setFilter] = useState('all')
  const unreadItems = items.filter(({ key }) => !readKeys.has(key))
  const visibleItems = filter === 'unread' ? unreadItems : items

  return <div className="content-page secretary-notifications-page">
    <PageHeader
      eyebrow="UPDATES"
      title="Notifications"
      subtitle="Overdue, upcoming, and unassigned Job Orders that need attention."
      action={<span className="count-chip">{unreadItems.length} unread</span>}
    />
    <section className="surface-card admin-notifications-list" aria-label="Order notifications">
      <header className="notification-center-toolbar">
        <div className="notification-center-filters" role="group" aria-label="Filter notifications">
          <button className={filter === 'all' ? 'is-selected' : ''} type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All <b>{items.length}</b></button>
          <button className={filter === 'unread' ? 'is-selected' : ''} type="button" aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}>Unread <b>{unreadItems.length}</b></button>
        </div>
        <button className="button button-secondary" type="button" disabled={!unreadItems.length} onClick={onMarkAllRead}>Mark all as read</button>
      </header>
      {visibleItems.length ? <div className="notification-page-list">
        {visibleItems.map(({ order, alert, key }) => {
          const dueDate = order.dueDate
            ? formatDate(order.dueDate, { month: 'short', day: 'numeric', year: 'numeric' })
            : 'No due date'
          const isRead = readKeys.has(key)
          return <article className={`notification-page-item notification-page-item--order ${isRead ? 'is-read' : 'is-unread'}`} key={key}>
            <span className={`notification-page-indicator notification-page-${alert.toLowerCase().replaceAll(' ', '-')}`} aria-hidden="true" />
            <div className="notification-page-copy">
              <strong>{alert}</strong>
              <div className="notification-page-meta"><span>Job order</span><time>{dueDate}</time></div>
              <span>{order.number || 'Job Order'} · {order.customerName || 'Customer not specified'}</span>
            </div>
            <div className="notification-page-actions">
              <button className="button button-small" type="button" onClick={() => { onMarkRead(key); onOpenOrder(order) }}>View order</button>
            </div>
          </article>
        })}
      </div> : <div className="admin-notification-empty"><strong>{filter === 'unread' ? "You're all caught up" : 'No notifications yet'}</strong><p>{filter === 'unread' ? 'There are no unread Job Order alerts.' : 'New Job Order alerts will appear here when they need attention.'}</p></div>}
    </section>
  </div>
}

function GenericPage({ page, workspace, onOpenOrder, onEditOrder, role, onSaveSettings, notificationItems, notificationReadKeys, onMarkNotificationRead, onMarkAllNotificationsRead }) {
  const [scheduleStatus, setScheduleStatus] = useState('All')
  if (page === 'Customers') return <CustomerPage workspace={workspace} />

  if (page === 'Notifications') {
    return <NotificationsPage
      items={notificationItems}
      readKeys={notificationReadKeys}
      onOpenOrder={onOpenOrder}
      onMarkRead={onMarkNotificationRead}
      onMarkAllRead={onMarkAllNotificationsRead}
    />
  }

  if (page === 'Schedule / Calendar') {
    const scheduleState = (order) => ['Completed', 'Cancelled'].includes(order.status) ? 'Done' : ['New', 'Confirmed'].includes(order.status) ? 'Pending' : 'Active'
    const statusTotals = ['All', 'Active', 'Pending', 'Done'].map((status) => [status, status === 'All' ? workspace.orders.length : workspace.orders.filter((order) => scheduleState(order) === status).length])
    const future = [...workspace.orders].filter((order) => scheduleStatus === 'All' || scheduleState(order) === scheduleStatus).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    return <div className="content-page secretary-schedule-page">
      <PageHeader eyebrow="PLANNING" title="Schedule & deadlines" subtitle="Upcoming deliveries and due dates at a glance." />
      <div className="customer-filter-bar schedule-status-bar" role="tablist" aria-label="Schedule status filters">
        {statusTotals.map(([status, total]) => <button key={status} className={scheduleStatus === status ? 'is-active' : ''} role="tab" aria-selected={scheduleStatus === status} onClick={() => setScheduleStatus(status)}>{status}<b>{total}</b></button>)}
      </div>
      <div className="surface-card schedule-page-list">
        <div className="schedule-list-header" aria-hidden="true"><span>Due date</span><span>Order #</span><span>Customer</span><span>Service / job</span><span>Status</span><span>Action</span></div>
        {future.map((order) => {
          const itemPreview = Array.isArray(order.lineItems)
            ? order.lineItems.map((item) => item.item || item.service).filter(Boolean).join(' · ')
            : ''
          const detailsPreview = order.description?.trim() || itemPreview
          return <div className="schedule-row" key={order.id}>
            <div className="schedule-day"><b>{new Date(`${order.dueDate}T00:00:00`).getDate()}</b><small>{new Intl.DateTimeFormat('en', { month: 'short' }).format(new Date(`${order.dueDate}T00:00:00`))}</small></div>
            <button className="schedule-order-number link-button" type="button" onClick={() => onOpenOrder(order)}>{order.number || '—'}</button>
            <div className="schedule-customer" title={order.customerName || 'Customer not specified'}>
              <strong>{order.customerName || 'Customer not specified'}</strong>
            </div>
            <div className="schedule-info" title={order.service || detailsPreview || 'Service not specified'}>
              <strong>{order.service || 'Service not specified'}</strong>
              {detailsPreview && <small className="schedule-info-preview" title={detailsPreview}>{detailsPreview}</small>}
            </div>
            <StatusBadge order={order} />
            <button className="button button-small" onClick={() => onOpenOrder(order)}>Details</button>
          </div>
        })}
        {!future.length && <EmptyState title={`No ${scheduleStatus.toLowerCase()} orders`} message="Try another schedule status." />}
      </div>
    </div>
  }

  if (page === 'Staff / Assignments') return <StaffPage workspace={workspace} role={role} />

  if (page === 'Reports') return <ReportsPage workspace={workspace} />

  return <SettingsPage workspace={workspace} role={role} onSaveSettings={onSaveSettings} />
}

function ReportsPage({ workspace }) {
  const defaultConfig = () => ({
    title: 'Order Report',
    dateBy: 'createdAt',
    fromDate: '',
    toDate: '',
    statuses: [],
    paymentStatuses: [],
    customer: '',
    item: '',
    staff: '',
    columns: REPORT_COLUMNS.map(([key]) => key),
    groupBy: '',
    sortBy: 'dueDate',
    sortDirection: 'asc',
  })
  const [config, setConfig] = useState(defaultConfig)
  const [generatedConfig, setGeneratedConfig] = useState(null)
  const [generationError, setGenerationError] = useState('')
  const staffById = useMemo(() => Object.fromEntries(workspace.staff.map((person) => [person.id, person])), [workspace.staff])
  const customers = [...new Set(workspace.orders.map((order) => order.customerName).filter(Boolean))].sort()
  const items = [...new Set(workspace.orders.flatMap((order) => (
    Array.isArray(order.lineItems) && order.lineItems.length
      ? order.lineItems.map((item) => item.item).filter(Boolean)
      : order.service ? [order.service] : []
  )))].sort()
  const updateConfig = (field, value) => setConfig((current) => ({ ...current, [field]: value }))
  const updateSelectedValues = (field, value, checked) => setConfig((current) => ({
    ...current,
    [field]: checked ? [...new Set([...current[field], value])] : current[field].filter((item) => item !== value),
  }))

  const generateWithConfig = (nextConfig) => {
    if (nextConfig.fromDate && nextConfig.toDate && nextConfig.fromDate > nextConfig.toDate) {
      setGeneratedConfig(null)
      setGenerationError('The start date must be on or before the end date.')
      return
    }
    if (!nextConfig.columns.length) {
      setGeneratedConfig(null)
      setGenerationError('Choose at least one report column.')
      return
    }
    setGenerationError('')
    setGeneratedConfig({
      ...nextConfig,
      statuses: [...nextConfig.statuses],
      paymentStatuses: [...nextConfig.paymentStatuses],
      columns: [...nextConfig.columns],
    })
  }
  const generateReport = (event) => {
    event.preventDefault()
    generateWithConfig(config)
  }
  const applyPreset = (overrides) => {
    const nextConfig = { ...defaultConfig(), ...overrides }
    setConfig(nextConfig)
    generateWithConfig(nextConfig)
  }
  const setDateRange = (range) => setConfig((current) => ({ ...current, ...range }))
  const resetReportOptions = () => {
    setConfig(defaultConfig())
    setGeneratedConfig(null)
    setGenerationError('')
  }

  const report = useMemo(() => buildReportData(workspace.orders, staffById, generatedConfig), [generatedConfig, staffById, workspace.orders])
  const livePreview = useMemo(() => buildReportData(workspace.orders, staffById, config), [config, staffById, workspace.orders])

  const visibleColumns = REPORT_COLUMNS.filter(([key]) => generatedConfig?.columns.includes(key))
  const groupOptions = [
    ['', 'No grouping'],
    ['status', 'Order status'],
    ['paymentStatus', 'Payment status'],
    ['customerName', 'Customer'],
    ['service', 'Service / item'],
    ['assignedTo', 'Assigned staff'],
    ['priority', 'Priority'],
  ]
  const reportFilename = (generatedConfig?.title || 'custom-report')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'custom-report'
  const today = toLocalISODate(new Date())
  const dateShortcuts = [
    { label: 'Today', range: { fromDate: today, toDate: today } },
    { label: 'This Week', range: getCurrentWeekRange() },
    { label: 'This Month', range: getCurrentMonthRange() },
  ]
  const closedStatuses = ['Completed', 'Cancelled']
  const presets = [
    {
      title: 'Unpaid & Partial Balances',
      description: 'Outstanding payments, highest balance first.',
      config: { title: 'Unpaid & Partial Balances', paymentStatuses: ['Unpaid', 'Partial'], sortBy: 'balance', sortDirection: 'desc' },
    },
    {
      title: 'Due This Week',
      description: 'Open orders due Monday through Sunday.',
      config: { title: 'Due This Week', dateBy: 'dueDate', ...getCurrentWeekRange(), statuses: ORDER_STATUSES.filter((status) => !closedStatuses.includes(status)) },
    },
    {
      title: 'Monthly Completed Orders',
      description: 'Orders completed and created this month.',
      config: { title: 'Monthly Completed Orders', dateBy: 'createdAt', ...getCurrentMonthRange(), statuses: ['Completed'] },
    },
    {
      title: 'Staff Workload',
      description: 'Open work grouped by assigned staff.',
      config: { title: 'Staff Workload', statuses: ORDER_STATUSES.filter((status) => !closedStatuses.includes(status)), groupBy: 'assignedTo' },
    },
  ]
  const quickInsightOrders = workspace.orders.filter((order) => !order.isDraft)
  const quickInsightTotal = quickInsightOrders.reduce((sum, order) => sum + Number(order.total || 0), 0)
  const quickInsightCollected = quickInsightOrders.reduce((sum, order) => sum + Number(order.deposit || 0), 0)
  const quickInsightBalance = quickInsightOrders.reduce((sum, order) => sum + Math.max(0, Number(order.total || 0) - Number(order.deposit || 0)), 0)

  const downloadCsv = () => {
    const headers = [...(generatedConfig.groupBy ? ['Group'] : []), ...visibleColumns.map(([, label]) => label)]
    const rows = report.groups.flatMap((group) => group.orders.map((order) => [
      ...(generatedConfig.groupBy ? [group.label] : []),
      ...visibleColumns.map(([key]) => getReportValue(order, key, staffById)),
    ]))
    const csv = `\uFEFF${[headers, ...rows].map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\n')}`
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${reportFilename}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  return <div className="content-page reports-page">
    <PageHeader eyebrow="INSIGHTS" title="Reports" subtitle="Build custom order reports with filters, selected columns, and grouping." />
    <section className="report-quick-insights" aria-label="Quick insights">
      <article><span>Orders</span><strong>{quickInsightOrders.length}</strong></article>
      <article><span>Order value</span><strong>{formatMoney(quickInsightTotal)}</strong></article>
      <article><span>Collected</span><strong>{formatMoney(quickInsightCollected)}</strong></article>
      <article><span>Open balance</span><strong>{formatMoney(quickInsightBalance)}</strong></article>
    </section>
    <section className="report-presets" aria-labelledby="report-presets-title">
      <div className="report-section-heading"><div><p className="eyebrow">QUICK START</p><h2 id="report-presets-title">One-click reports</h2></div><span>Click a preset to generate it, then adjust the settings below if needed.</span></div>
      <div className="report-preset-grid">{presets.map((preset) => <button className="report-preset-card" type="button" key={preset.title} onClick={() => applyPreset(preset.config)}><strong>{preset.title}</strong><small>{preset.description}</small><span>Generate report <b aria-hidden="true">→</b></span></button>)}</div>
    </section>
    <form className="surface-card report-builder" onSubmit={generateReport}>
      <div className="report-builder-heading"><div><p className="eyebrow">CUSTOM REPORT</p><h2>Report settings</h2><p>Choose the order data, filters, and layout for your report.</p></div><label className="field report-title-field">Report title<input value={config.title} onChange={(event) => updateConfig('title', event.target.value)} maxLength="80" /></label></div>
      <div className="report-controls-grid">
        <fieldset className="report-control-group"><legend>Date range</legend><div className="report-control-fields"><label className="field">Date to filter<select value={config.dateBy} onChange={(event) => updateConfig('dateBy', event.target.value)}><option value="createdAt">Created date</option><option value="dueDate">Due date</option></select></label><label className="field">From<input type="date" value={config.fromDate} onChange={(event) => updateConfig('fromDate', event.target.value)} /></label><label className="field">To<input type="date" value={config.toDate} onChange={(event) => updateConfig('toDate', event.target.value)} /></label></div><div className="report-date-shortcuts">{dateShortcuts.map(({ label, range }) => <button className={`button button-small ${config.fromDate === range.fromDate && config.toDate === range.toDate ? 'is-selected' : ''}`} type="button" key={label} onClick={() => setDateRange(range)}>{label}</button>)}</div></fieldset>
        <fieldset className="report-control-group"><legend>Order filters</legend><div className="report-control-fields"><label className="field">Customer<select value={config.customer} onChange={(event) => updateConfig('customer', event.target.value)}><option value="">All customers</option>{customers.map((customer) => <option key={customer}>{customer}</option>)}</select></label><label className="field">Service / item<select value={config.item} onChange={(event) => updateConfig('item', event.target.value)}><option value="">All services</option>{items.map((item) => <option key={item}>{item}</option>)}</select></label><label className="field">Assigned staff<select value={config.staff} onChange={(event) => updateConfig('staff', event.target.value)}><option value="">All staff</option>{workspace.staff.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}</select></label></div></fieldset>
        <fieldset className="report-control-group"><legend>Order status</legend><div className="report-check-toolbar"><p className="report-control-hint">Choose specific statuses or leave on all.</p><div><button className={`button button-small ${config.statuses.length ? '' : 'is-selected'}`} type="button" onClick={() => updateConfig('statuses', [])}>All (default)</button><button className="button button-small" type="button" onClick={() => updateConfig('statuses', [...ORDER_STATUSES])}>Select all</button></div></div><div className="report-check-grid">{ORDER_STATUSES.map((status) => <label className="report-check" key={status}><input type="checkbox" checked={config.statuses.includes(status)} onChange={(event) => updateSelectedValues('statuses', status, event.target.checked)} /><span>{status}</span></label>)}</div></fieldset>
        <fieldset className="report-control-group"><legend>Payment status</legend><div className="report-check-toolbar"><p className="report-control-hint">Choose specific payments or leave on all.</p><div><button className={`button button-small ${config.paymentStatuses.length ? '' : 'is-selected'}`} type="button" onClick={() => updateConfig('paymentStatuses', [])}>All (default)</button><button className="button button-small" type="button" onClick={() => updateConfig('paymentStatuses', [...REPORT_PAYMENT_STATUSES])}>Select all</button></div></div><div className="report-check-grid report-payment-check-grid">{REPORT_PAYMENT_STATUSES.map((status) => <label className="report-check" key={status}><input type="checkbox" checked={config.paymentStatuses.includes(status)} onChange={(event) => updateSelectedValues('paymentStatuses', status, event.target.checked)} /><span>{status}</span></label>)}</div></fieldset>
      </div>
      <details className="report-advanced"><summary><span>Customize columns & sorting</span><small>Advanced options</small></summary><div className="report-advanced-grid">
        <fieldset className="report-control-group report-column-group"><legend>Report columns</legend><div className="report-column-actions"><span>Choose the fields shown in the preview and CSV.</span><div><button className="button button-small" type="button" onClick={() => updateConfig('columns', REPORT_COLUMNS.map(([key]) => key))}>Select all</button><button className="button button-small" type="button" onClick={() => updateConfig('columns', [])}>Clear</button></div></div><div className="report-column-grid">{REPORT_COLUMNS.map(([key, label]) => <label className="report-check" key={key}><input type="checkbox" checked={config.columns.includes(key)} onChange={(event) => updateSelectedValues('columns', key, event.target.checked)} /><span>{label}</span></label>)}</div></fieldset>
        <fieldset className="report-control-group"><legend>Grouping & sorting</legend><div className="report-control-fields"><label className="field">Group by<select value={config.groupBy} onChange={(event) => updateConfig('groupBy', event.target.value)}>{groupOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className="field">Sort by<select value={config.sortBy} onChange={(event) => updateConfig('sortBy', event.target.value)}>{REPORT_COLUMNS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label className="field">Order<select value={config.sortDirection} onChange={(event) => updateConfig('sortDirection', event.target.value)}><option value="asc">Ascending</option><option value="desc">Descending</option></select></label></div></fieldset>
      </div></details>
      {generationError && <p className="report-generation-error" role="alert">{generationError}</p>}
      <div className="report-builder-footer"><p>Matching orders: <strong>{livePreview.orders.length}</strong> ({formatMoney(livePreview.total)} total)</p><div className="report-builder-actions"><button className="button button-primary" type="submit">Generate report</button><button className="button" type="button" onClick={resetReportOptions}>Reset options</button></div></div>
    </form>
    {generatedConfig && <section className="surface-card report-output">
      <header className="report-output-header"><div><p className="eyebrow">REPORT PREVIEW</p><h2>{generatedConfig.title || 'Custom report'}</h2><p>{report.orders.length} orders · {generatedConfig.dateBy === 'createdAt' ? 'Created date' : 'Due date'}{generatedConfig.fromDate ? ` from ${formatDate(generatedConfig.fromDate)}` : ''}{generatedConfig.toDate ? ` to ${formatDate(generatedConfig.toDate)}` : ''}</p></div><div className="report-output-actions"><button className="button button-small" type="button" onClick={downloadCsv}>Download CSV</button><button className="button button-small button-primary" type="button" onClick={() => window.print()}>Print / Save as PDF</button></div></header>
      <div className="report-summary-grid"><div><span>Orders</span><strong>{report.orders.length}</strong></div><div><span>Order value</span><strong>{formatMoney(report.total)}</strong></div><div><span>Collected</span><strong>{formatMoney(report.collected)}</strong></div><div><span>Open balance</span><strong>{formatMoney(report.balance)}</strong></div></div>
      <div className="table-scroll report-preview-scroll"><table className="data-table report-preview-table"><thead><tr>{visibleColumns.map(([key, label]) => <th key={key}>{label}</th>)}</tr></thead>
        {report.groups.map((group, index) => <tbody key={generatedConfig.groupBy ? group.label : `all-${index}`}>{generatedConfig.groupBy && <tr className="report-group-row"><th colSpan={visibleColumns.length}>{group.label}<small>{group.orders.length} orders</small></th></tr>}{group.orders.map((order) => <tr key={order.id}>{visibleColumns.map(([key]) => <td key={key}>{formatReportValue(getReportValue(order, key, staffById), key)}</td>)}</tr>)}</tbody>)}
        {!report.orders.length && <tbody><tr><td colSpan={visibleColumns.length}><EmptyState title="No orders match these settings" message="Adjust the filters and generate the report again." /></td></tr></tbody>}
      </table></div>
    </section>}
  </div>
}

function SettingsPage({ workspace, role, onSaveSettings }) {
  const [settings, setSettings] = useState(workspace.settings || { orderPrefix: 'JO', reminderDays: 2, businessName: 'Simbulan Industries' })
  const isAdmin = role === 'admin'
  return <div className="content-page"><PageHeader eyebrow="WORKSPACE" title="Settings" subtitle="Preferences and access controls for the order workspace." /><form className="surface-card settings-card" onSubmit={(event) => { event.preventDefault(); onSaveSettings(settings) }}><div><h2>Order preferences</h2><p>Configure how new job orders are numbered and when deadlines need attention.</p></div><div className="settings-form-grid"><label className="field">Order number prefix<input value={settings.orderPrefix} maxLength="6" disabled={!isAdmin} onChange={(event) => setSettings({ ...settings, orderPrefix: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} /></label><label className="field">Deadline reminder (days)<input type="number" min="0" max="30" value={settings.reminderDays} disabled={!isAdmin} onChange={(event) => setSettings({ ...settings, reminderDays: Number(event.target.value) })} /></label><label className="field field-wide">Business name<input value={settings.businessName} disabled={!isAdmin} onChange={(event) => setSettings({ ...settings, businessName: event.target.value })} /></label></div>{isAdmin ? <button className="button button-primary settings-save" type="submit">Save settings</button> : <p className="settings-callout">Admin access is required to change workspace settings. Secretaries can create, edit, assign, and update orders.</p>}<div className="settings-divider" /><div><h2>Data & security</h2><p>This demo saves data in this browser. Use a protected API and database to share data between staff and enforce role permissions in production.</p></div></form></div>
}

export function OrderModal({ order, workspace, onClose, onSave, onAddCustomer, role, readOnly = false }) {
  const isEditing = Boolean(order?.id)
  const [form, setForm] = useState(() => getOrderFormValues(order, workspace))
  const [errors, setErrors] = useState({})
  const [modalStep, setModalStep] = useState(1)
  const [proofDepartment, setProofDepartment] = useState('')
  const [proofImages, setProofImages] = useState([])
  const [closeConfirmationOpen, setCloseConfirmationOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const lineItems = form.lineItems || []
  const totalQuantity = lineItems.reduce((sum, item) => item.item.trim()
    ? sum + Math.max(0, Number(item.quantity) || 0)
    : sum, 0)
  const lineItemTotal = lineItems.reduce((sum, item) => item.item.trim()
    ? sum + Math.max(0, Number(item.quantity) || 0) * Math.max(0, Number(item.unitPrice) || 0)
    : sum, 0)
  const calculatedPricing = calculateOrderPricing(lineItemTotal, form.discountPercent ?? 0, form.discount)
  const pricing = isEditing && readOnly && order.vatAmount == null
    ? {
      ...calculatedPricing,
      itemSubtotal: Number(order.price) || calculatedPricing.itemSubtotal,
      discountAmount: Number(order.discount) || 0,
      vatRate: 0,
      vatAmount: null,
      grossTotal: Number(order.total) || calculatedPricing.grossTotal,
    }
    : calculatedPricing
  const { discountAmount, vatAmount, vatRate, grossTotal } = pricing
  const total = grossTotal
  const balance = Math.max(0, total - Number(form.deposit || 0))

  const setField = (field, value) => setForm((current) => ({ ...current, [field]: value }))
  const setContactField = (field, value) => {
    setField(field, value)
    setErrors((current) => ({ ...current, [field]: undefined }))
  }
  const setLineItem = (index, field, value) => setForm((current) => ({
    ...current,
    lineItems: (current.lineItems || []).map((item, itemIndex) => itemIndex === index ? { ...item, [field]: value } : item),
  }))
  const addLineItem = () => {
    setForm((current) => ({
      ...current,
      lineItems: [...(current.lineItems || []), { quantity: 1, unit: '', item: '', unitPrice: '' }],
    }))
    setErrors((current) => ({ ...current, lineItems: undefined }))
  }
  const removeLineItem = (index) => {
    setForm((current) => ({
      ...current,
      lineItems: (current.lineItems || []).length > 1
        ? current.lineItems.filter((_, itemIndex) => itemIndex !== index)
        : current.lineItems,
    }))
    setErrors((current) => ({ ...current, lineItems: undefined }))
  }
  const materialPov = form.materialPov || {}
  const setMaterialPov = (field, value) => setField('materialPov', { ...materialPov, [field]: value })
  const attachFiles = (event) => {
    const names = Array.from(event.target.files || []).map((file) => file.name)
    setField('files', [...new Set([...(form.files || []), ...names])])
  }
  const submit = (event, isDraft) => {
    event.preventDefault()
    if (isSaving) return
    const nextErrors = {}
    const phone = String(form.customerPhone || '').trim()
    const email = String(form.customerEmail || '').trim()
    if (!isDraft) {
      if (!form.number.trim()) nextErrors.number = 'Enter the job order number.'
      if (!form.customerName.trim()) nextErrors.customerName = 'Enter the customer name.'
      if (!form.dueDate) nextErrors.dueDate = 'Choose a due date.'
      if (form.status === 'Cancelled' && !form.cancelReason?.trim()) nextErrors.cancelReason = 'Enter the reason for cancellation.'
      const lineItemErrors = lineItems.map((item) => ({
        quantity: Number(item.quantity) < 1 ? 'Quantity must be at least one.' : '',
        unit: !item.unit ? 'Choose a unit.' : '',
        item: !item.item.trim() ? 'Enter an item name.' : '',
        unitPrice: Number(item.unitPrice) < 1 || !Number.isInteger(Number(item.unitPrice)) ? 'Enter a whole-peso unit price of at least 1.' : '',
      }))
      if (lineItemErrors.some((item) => item.quantity || item.unit || item.item || item.unitPrice)) nextErrors.lineItems = lineItemErrors
    }
    if (phone && !/^09\d{9}$/.test(phone)) nextErrors.customerPhone = 'Enter an 11-digit mobile number starting with 09.'
    if (email && !isValidGmailAddress(email)) nextErrors.customerEmail = 'Enter a valid Gmail address ending in @gmail.com.'
    if (discountAmount < 0 || Number(form.deposit) < 0) nextErrors.price = 'Amounts cannot be negative.'
    if (form.deposit !== '' && !Number.isInteger(Number(form.deposit))
      && (!isEditing || Number(form.deposit) !== Number(order.deposit))) {
      nextErrors.deposit = 'Enter the amount paid as a whole number of pesos.'
    }
    if (Number(form.deposit) > total && (!isEditing || Number(form.deposit) !== Number(order.deposit))) {
      nextErrors.deposit = 'Amount paid cannot exceed the gross total.'
    }
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return
    const status = isDraft ? 'New' : form.status === 'New' ? 'Pending' : form.status
    const currentStatus = isEditing ? order.status : ''
    const history = [...(form.history || [])]
    if (!isEditing) history.push({ status, user: 'Secretary', date: todayISO(), note: isDraft ? 'Saved as draft' : 'Order created' })
    else if (currentStatus !== status) history.push({ status, user: 'Secretary', date: todayISO(), note: status === 'Cancelled' ? `Order cancelled: ${form.cancelReason}` : 'Order updated' })
    const paymentHistory = [...(form.paymentHistory || [])]
    if (!isDraft && !isEditing && Number(form.deposit) > 0 && paymentHistory.length === 0) {
      paymentHistory.push({ amount: Number(form.deposit), method: form.paymentMethod || 'Cash', date: todayISO(), note: 'Initial deposit' })
    }
    const savedLineItems = lineItems.map((item) => ({
      quantity: Number(item.quantity) || 0,
      unit: item.unit || '',
      item: item.item.trim(),
      unitPrice: Math.max(0, Number(item.unitPrice) || 0),
    }))
    const firstLineItem = savedLineItems[0] || { quantity: 0, unit: '', item: '' }
    onSave({
      ...form,
      lineItems: savedLineItems,
      price: pricing.itemSubtotal,
      discount: discountAmount,
      vatRate,
      vatAmount,
      discountPercent: form.discountPercent === '' ? '' : Number(form.discountPercent) || 0,
      quantity: totalQuantity,
      unit: firstLineItem.unit,
      service: savedLineItems.map((item) => item.item).filter(Boolean).join(', '),
      id: form.id || `ord-${Date.now()}`,
      customerName: form.customerName,
      customerPhone: phone,
      customerEmail: email,
      number: form.number.trim(),
      total,
      balance,
      deposit: Number(form.deposit) || 0,
      paymentStatus: getPaymentStatus(total, form.deposit),
      status,
      isDraft,
      createdAt: form.createdAt || todayISO(),
      history,
      paymentHistory,
    })
    setIsSaving(true)
  }

  const printSlip = () => window.print()
  const continueToMaterialPov = () => {
    const lineItemErrors = lineItems.map((item) => ({
      unit: !item.unit ? 'Choose a unit.' : '',
      item: !item.item.trim() ? 'Enter an item name.' : '',
      unitPrice: item.item.trim() && (Number(item.unitPrice) < 1 || !Number.isInteger(Number(item.unitPrice))) ? 'Enter a whole-peso unit price of at least 1.' : '',
    }))
    if (lineItemErrors.some((item) => item.unit || item.item || item.unitPrice)) {
      setErrors((current) => ({ ...current, lineItems: lineItemErrors }))
      return
    }
    setErrors((current) => ({ ...current, lineItems: undefined }))
    setModalStep(2)
  }
  const requestClose = () => {
    if (!isEditing && !readOnly) setCloseConfirmationOpen(true)
    else onClose()
  }
  const viewProofImages = (department, images) => {
    setProofDepartment(department)
    setProofImages(images)
  }

  return (
    <div className="modal-backdrop">
      <section className={`order-modal ${readOnly ? 'read-only-order-modal' : ''}`} role="dialog" aria-modal="true" aria-labelledby="order-modal-title">
        <header className="modal-header"><div><p className="eyebrow">{readOnly ? 'JOB ORDER DETAILS' : isEditing ? 'UPDATE WORK ORDER' : 'NEW WORK ORDER'}</p><h2 id="order-modal-title">{readOnly ? order.number : isEditing ? `Edit ${order.number}` : 'Create job order'}</h2></div><button className="icon-button close-button" type="button" aria-label="Close job order" onClick={requestClose}>×</button></header>
        <form className={`order-form ${modalStep === 2 ? 'material-step' : ''}`} onSubmit={(event) => submit(event, false)}>
          {order?.id && <div className="form-section department-progress-section"><DepartmentProgressView form={form} orderId={order.id} onViewImages={viewProofImages} role={role} /></div>}
          <fieldset className="order-form-fields" disabled={readOnly}>
            <div className="form-section"><h3>Customer & job</h3>
              <div className="form-grid customer-contact-fields"><label className="field"><span className="field-label">Job Order no. <span className="required">*</span></span><input type="text" value={form.number} onChange={(event) => setField('number', event.target.value)} placeholder="Enter job order number" />{errors.number && <small className="field-error">{errors.number}</small>}</label><label className="field"><span className="field-label">Customer name <span className="required">*</span></span><input placeholder="Enter customer name" value={form.customerName} onChange={(event) => setField('customerName', event.target.value)} />{errors.customerName && <small className="field-error">{errors.customerName}</small>}</label><label className="field"><span className="field-label">Phone</span><input type="tel" inputMode="numeric" maxLength="11" autoComplete="tel-national" placeholder="09XXXXXXXXX" value={form.customerPhone} aria-invalid={Boolean(errors.customerPhone)} onChange={(event) => setContactField('customerPhone', normalizePhoneInput(event.target.value))} />{errors.customerPhone && <small className="field-error">{errors.customerPhone}</small>}</label><label className="field"><span className="field-label">Email (Gmail only)</span><input type="email" maxLength="254" autoComplete="email" placeholder="name@gmail.com" value={form.customerEmail} aria-invalid={Boolean(errors.customerEmail)} onChange={(event) => setContactField('customerEmail', event.target.value)} />{errors.customerEmail && <small className="field-error">{errors.customerEmail}</small>}</label><label className="field"><span className="field-label">Address</span><input placeholder="Enter address" value={form.customerAddress} onChange={(event) => setField('customerAddress', event.target.value)} /></label></div>
              <div className="job-order-items-heading"><div><h4>Job order items</h4><p>Set the quantity and unit price for each item.</p></div><button className="button button-small job-item-add" type="button" onClick={addLineItem}>+ Add row</button></div>
              <div className="job-item-table-wrap"><table className="job-item-table job-order-items-table"><thead><tr><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Item</th><th scope="col">Unit Price</th><th scope="col">Total Price</th><th scope="col">Remove</th></tr></thead><tbody>{lineItems.map((item, index) => {
                const rowErrors = errors.lineItems?.[index] || {}
                const amount = Math.max(0, Number(item.quantity) || 0) * Math.max(0, Number(item.unitPrice) || 0)
                return <tr key={index}><td><input aria-label={`Quantity, row ${index + 1}`} type="number" min="1" step="1" value={item.quantity} aria-invalid={Boolean(rowErrors.quantity)} onChange={(event) => setLineItem(index, 'quantity', event.target.value)} />{rowErrors.quantity && <small className="field-error">{rowErrors.quantity}</small>}</td><td><select aria-label={`Unit, row ${index + 1}`} value={item.unit || ''} aria-invalid={Boolean(rowErrors.unit)} onChange={(event) => setLineItem(index, 'unit', event.target.value)}><option value="">Choose unit</option>{UNIT_OPTIONS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select>{rowErrors.unit && <small className="field-error">{rowErrors.unit}</small>}</td><td><div className="job-item-value"><input aria-label={`Item, row ${index + 1}`} value={item.item} aria-invalid={Boolean(rowErrors.item)} onChange={(event) => setLineItem(index, 'item', event.target.value)} placeholder="e.g. Reception counter" /></div>{rowErrors.item && <small className="field-error">{rowErrors.item}</small>}</td><td><input aria-label={`Unit price, row ${index + 1}`} type="number" min="1" step="1" value={item.unitPrice ?? ''} aria-invalid={Boolean(rowErrors.unitPrice)} onChange={(event) => setLineItem(index, 'unitPrice', event.target.value)} />{rowErrors.unitPrice && <small className="field-error">{rowErrors.unitPrice}</small>}</td><td className="job-item-amount">{formatMoney(amount)}</td><td className="job-item-actions"><button className="job-item-remove" type="button" aria-label={`Remove item row ${index + 1}`} disabled={lineItems.length === 1} onClick={() => removeLineItem(index)}>×</button></td></tr>
              })}</tbody></table></div>
              <div className="form-grid"><label className="field field-full"><span className="field-label">Description / notes</span><textarea rows="3" value={form.description} onChange={(event) => setField('description', event.target.value)} placeholder="Specifications, measurements, finish, and other instructions" /></label></div>
            </div>
            <div className="form-section"><h3>Schedule & assignment</h3><div className="form-grid"><label className="field"><span className="field-label">Priority</span><select value={form.priority} onChange={(event) => setField('priority', event.target.value)}><option>Low</option><option>Normal</option><option>Urgent</option></select></label><label className="field"><span className="field-label">Due date <span className="required">*</span></span><input type="date" value={form.dueDate} onChange={(event) => setField('dueDate', event.target.value)} />{errors.dueDate && <small className="field-error">{errors.dueDate}</small>}</label>{isEditing && <label className="field"><span className="field-label">Order status</span><select value={form.status} onChange={(event) => setField('status', event.target.value)}>{ORDER_STATUSES.map((status) => <option key={status}>{status}</option>)}</select></label>}<div className="field field-full assignment-field"><span className="field-label">Assign staff</span><div className="department-checkboxes" role="group" aria-label="Assign departments">{ASSIGNMENT_DEPARTMENTS.map((department) => <label className="department-checkbox" key={department}><input type="checkbox" value={department} checked={(form.assignedDepartments || []).includes(department)} onChange={(event) => setField('assignedDepartments', event.target.checked ? [...new Set([...(form.assignedDepartments || []), department])] : (form.assignedDepartments || []).filter((item) => item !== department))} /><span>{department}</span></label>)}</div></div>{isEditing && form.status === 'Cancelled' && <label className="field field-full"><span className="field-label">Cancellation reason <span className="required">*</span></span><textarea rows="3" value={form.cancelReason || ''} onChange={(event) => setField('cancelReason', event.target.value)} placeholder="Explain why this job order was cancelled" />{errors.cancelReason && <small className="field-error">{errors.cancelReason}</small>}</label>}</div></div>
            <section className="form-section material-pov-section">
              <div className="material-pov-heading"><div><p className="eyebrow">STEP 2 OF 2</p><h3>Material POV</h3><p>Review pricing and payment, then record material and document details.</p></div><span className="count-chip">{form.number || 'New order'}</span></div>
              <div className="material-pov-grid">
                <div className="material-linked-items">
                  <span className="field-label">Job order items <small>From Job Order</small></span>
                  <div className="job-item-table-wrap">
                    <table className="job-item-table material-item-table">
                      <thead><tr><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Item</th><th scope="col">Unit Price</th><th scope="col">Total Amount</th></tr></thead>
                      <tbody>{lineItems.map((item, index) => {
                        const amount = Math.max(0, Number(item.quantity) || 0) * Math.max(0, Number(item.unitPrice) || 0)
                        return <tr key={index}>
                          <td>{item.quantity}</td><td>{item.unit || '—'}</td><td>{item.item || '—'}</td>
                          <td>{formatMoney(Number(item.unitPrice) || 0)}</td>
                          <td className="material-item-amount">{formatMoney(amount)}</td>
                        </tr>
                      })}</tbody>
                    </table>
                  </div>
                </div>
                {isEditing && <>
                  <div className="material-pricing-section field-full">
                    <h4>Price & payment</h4>
                    <div className="material-pricing-content">
                      <section className="material-pricing-block" aria-labelledby="price-breakdown-title">
                        <h5 id="price-breakdown-title">Price breakdown</h5>
                        <div className="form-grid">
                          <label className="field">Items subtotal<input value={formatMoney(lineItemTotal)} readOnly /></label>
                          <label className="field">Discount (%)<select value={form.discountPercent ?? 0} onChange={(event) => setField('discountPercent', event.target.value)}>{form.discountPercent === '' && <option value="">Keep current discount</option>}{DISCOUNT_PERCENTAGES.map((percent) => <option key={percent} value={percent}>{percent === 0 ? 'No discount' : `${percent}%`}</option>)}</select>{form.discountPercent === '' && <small>Current amount: {formatMoney(form.discount)}. Choose a percentage to change it.</small>}{errors.price && <small className="field-error">{errors.price}</small>}</label>
                          <label className="field">Discount amount<input value={formatMoney(discountAmount)} readOnly /></label>
                          <label className="field">VAT amount<input value={vatAmount == null ? '—' : formatMoney(vatAmount)} readOnly /></label>
                        </div>
                      </section>
                      <section className="material-pricing-block" aria-labelledby="payment-details-title">
                        <h5 id="payment-details-title">Payment details</h5>
                        <div className="form-grid">
                          <label className="field">Amount paid<input type="number" min="0" step="1" placeholder="Enter whole pesos" value={form.deposit} aria-invalid={Boolean(errors.deposit)} onChange={(event) => setField('deposit', normalizeWholePesoInput(event.target.value))} />{errors.deposit && <small className="field-error">{errors.deposit}</small>}</label>
                          <label className="field">Payment method<select value={form.paymentMethod} onChange={(event) => setField('paymentMethod', event.target.value)}><option value="">Choose method</option>{PAYMENT_METHODS.map((method) => <option key={method}>{method}</option>)}</select></label>
                          <div className="field payment-status-field"><span className="field-label">Payment status · automatic</span><span className={`payment-pill payment-${getPaymentStatus(total, form.deposit).toLowerCase()}`}>{getPaymentStatus(total, form.deposit)}</span><small>Based on amount paid versus gross total.</small></div>
                        </div>
                      </section>
                    </div>
                    <div className="material-step-summary"><div className="material-summary-heading"><strong>Payment summary</strong><small>Updates automatically as payment details change.</small></div><div className="total-summary"><span>Gross total <strong>{formatMoney(total)}</strong></span><span>Amount paid <strong>{formatMoney(Number(form.deposit) || 0)}</strong></span><span>Balance due <strong>{formatMoney(balance)}</strong></span></div></div>
                  </div>
                  <label className="field field-full order-item-description"><span className="field-label">Item description</span><textarea rows="5" value={materialPov.description || ''} onChange={(event) => setMaterialPov('description', event.target.value)} placeholder="Material, dimensions, specifications, finish, and special instructions" /></label>
                </>}
                <label className="field field-full"><span className="field-label">Attachment link</span><input value={materialPov.attachmentLink || ''} onChange={(event) => setMaterialPov('attachmentLink', event.target.value)} placeholder="Paste an attachment or drawing link" /></label>
              </div>
              <div className="material-documents" role="group" aria-label="Supporting documents">{['BOM', 'Drawing', 'Cutting list', 'Work program'].map((document) => <label key={document}><input type="checkbox" checked={(materialPov.documents || []).includes(document)} onChange={(event) => setMaterialPov('documents', event.target.checked ? [...new Set([...(materialPov.documents || []), document])] : (materialPov.documents || []).filter((item) => item !== document))} /><span>{document}</span></label>)}</div>
              <div className="material-signoffs">{['Prepared by', 'Approved by', 'Checked by', 'Received by'].map((role) => <label className="field" key={role}><span className="field-label">{role}</span><input value={(materialPov.signoffs || {})[role] || ''} onChange={(event) => setMaterialPov('signoffs', { ...(materialPov.signoffs || {}), [role]: event.target.value })} placeholder="Name" /></label>)}</div>
            </section>
            <div className="material-document-details">{(materialPov.documents || []).map((document) => <section className="material-document-card" key={document}><h4>{document}</h4><div className="material-document-fields"><label className="field"><span className="field-label">Comment</span><textarea rows="3" value={(materialPov.documentDetails || {})[document]?.comment || ''} onChange={(event) => setMaterialPov('documentDetails', { ...(materialPov.documentDetails || {}), [document]: { ...((materialPov.documentDetails || {})[document] || {}), comment: event.target.value } })} placeholder={`Add ${document.toLowerCase()} notes or comments`} /></label><label className="field"><span className="field-label">Attachment link</span><input value={(materialPov.documentDetails || {})[document]?.attachmentLink || ''} onChange={(event) => setMaterialPov('documentDetails', { ...(materialPov.documentDetails || {}), [document]: { ...((materialPov.documentDetails || {})[document] || {}), attachmentLink: event.target.value } })} placeholder="Paste the document or drawing link" /></label></div></section>)}{!(materialPov.documents || []).length && <p className="material-document-empty">Select a document above to add its comment and attachment link.</p>}</div>
          </fieldset>{readOnly && modalStep === 1 && !order?.id && <div className="form-section department-progress-section"><section className="department-progress-view"><div><p className="eyebrow">DEPARTMENT ROUTE</p><h3>Production progress</h3></div><div className="department-progress-list">{(form.assignedDepartments || []).map((department, index) => { const completed = (form.completedDepartments || []).includes(department); const isCurrent = form.currentDepartment === department; const images = (form.departmentProofs || {})[department] || []; return <article className={`department-progress-card ${completed ? 'is-completed' : isCurrent ? 'is-current' : ''}`} key={department}><span className="department-progress-check" aria-hidden="true">{completed ? '✓' : index + 1}</span><div><strong>{department}</strong><small>{completed ? 'Completed' : isCurrent ? 'Current department' : 'Upcoming step'}</small></div>{completed && <button type="button" onClick={() => setProofDepartment(department)}>View images{images.length ? ` (${images.length})` : ''}</button>}</article> })}</div></section></div>}<footer className="modal-actions">{readOnly ? modalStep === 1 ? <><span className="modal-spacer" /><button className="button button-primary" type="button" onClick={() => setModalStep(2)}>View Material POV</button></> : <><button className="button button-quiet" type="button" onClick={() => setModalStep(1)}>Back to job order</button><span className="modal-spacer" /><button className="button button-primary" type="button" onClick={onClose}>Close details</button></> : modalStep === 1 ? <><span className="modal-spacer" />{isEditing ? <button className="button button-primary" type="button" onClick={continueToMaterialPov}>Continue to Material POV</button> : <button className="button button-primary" type="submit" disabled={isSaving} aria-busy={isSaving}>{isSaving ? <span className="btn-spinner" aria-hidden="true" /> : 'Create order'}</button>}</> : <><button className="button button-quiet" type="button" disabled={isSaving} onClick={() => setModalStep(1)}>Back to job order</button><span className="modal-spacer" /><button className="button button-quiet" type="button" disabled={isSaving} onClick={printSlip}>Print job slip</button>{!isEditing && <button className="button button-quiet" type="button" disabled={isSaving} aria-busy={isSaving} onClick={(event) => submit(event, true)}>{isSaving ? <span className="btn-spinner" aria-hidden="true" /> : 'Save draft'}</button>}<button className="button button-primary" type="submit" disabled={isSaving} aria-busy={isSaving}>{isSaving ? <span className="btn-spinner" aria-hidden="true" /> : isEditing ? 'Save changes' : 'Create order'}</button></>}</footer>
        </form>
      </section>
      {closeConfirmationOpen && <div className="order-close-confirmation" role="alertdialog" aria-modal="true" aria-labelledby="close-order-title" aria-describedby="close-order-description"><div className="order-close-confirmation-card"><h3 id="close-order-title">Close this job order?</h3><p id="close-order-description">Any unsaved changes will be lost.</p><div className="order-close-confirmation-actions"><button className="button button-quiet" type="button" onClick={() => setCloseConfirmationOpen(false)}>No, keep editing</button><button className="button button-danger" type="button" onClick={onClose}>Yes, close</button></div></div></div>}
      {proofDepartment && <DepartmentProofModal department={proofDepartment} images={proofImages} onClose={() => setProofDepartment('')} />}
    </div>
  )
}

function OrderDrawer({ order, workspace, onClose, onEdit, onUpdateOrder, role }) {
  const [note, setNote] = useState('')
  const [payment, setPayment] = useState('')
  const staff = workspace.staff.find((person) => person.id === order.assignedTo)
  const customer = workspace.customers.find((person) => person.id === order.customerId)
  const addPayment = () => {
    const amount = Number(payment)
    if (!Number.isInteger(amount) || amount <= 0) return
    const updatedOrder = addOrderPayment(order, amount, {
      method: order.paymentMethod || 'Cash',
      date: todayISO(),
      note: 'Payment recorded',
    })
    if (!updatedOrder) return
    onUpdateOrder(updatedOrder, 'Payment recorded')
    setPayment('')
  }
  const addNote = () => {
    if (!note.trim()) return
    onUpdateOrder({ ...order, notes: [...(order.notes || []), { text: note.trim(), author: 'Secretary', date: todayISO() }] }, 'Internal note added')
    setNote('')
  }
  const sendUpdate = () => window.alert(`Customer update prepared for ${customer?.email || customer?.phone || order.customerName}. Connect an email/SMS service to send it.`)
  const duplicate = () => onEdit({
    ...order,
    id: '',
    number: nextOrderNumber(workspace.orders, workspace.settings?.orderPrefix),
    status: 'New',
    isDraft: false,
    createdAt: '',
    completedAt: '',
    deposit: 0,
    paymentStatus: 'Unpaid',
    paymentMethod: '',
    paymentHistory: [],
    history: [],
    notes: [],
  })
  const cancelOrder = () => {
    if (window.confirm(`Cancel ${order.number}?`)) {
      const cancelReason = window.prompt('Why is this job order being cancelled?')
      if (!cancelReason?.trim()) return
      onUpdateOrder({ ...order, status: 'Cancelled', cancelReason: cancelReason.trim(), history: [...(order.history || []), { status: 'Cancelled', user: 'Secretary', date: todayISO(), note: `Order cancelled: ${cancelReason.trim()}` }] }, 'Order cancelled')
      onClose()
    }
  }
  const lineItems = Array.isArray(order.lineItems) && order.lineItems.length
    ? order.lineItems
    : [{ quantity: order.quantity || 1, unit: order.unit || '', item: order.service || '', unitPrice: order.price || 0 }]
  const paymentStatus = getPaymentStatus(order.total, order.deposit)

  return <div className="drawer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><aside className="order-drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
    <header className="drawer-header"><div><p className="eyebrow">ORDER DETAILS</p><h2 id="drawer-title">{order.number}</h2></div><button className="icon-button close-button" onClick={onClose} aria-label="Close details">×</button></header>
    <div className="drawer-scroll">
      <div className="drawer-status-row"><StatusBadge order={order} /><span className={`priority priority-${order.priority.toLowerCase()}`}>{order.priority} priority</span></div>
      <section className="drawer-section"><h3>Job overview</h3><dl className="detail-list"><div><dt>Service</dt><dd>{order.service} <small>· {order.type}</small></dd></div><div><dt>Customer</dt><dd>{order.customerName}</dd></div><div><dt>Contact</dt><dd>{customer?.phone || order.customerPhone || '—'}<small>{customer?.email || order.customerEmail || ''}</small></dd></div><div><dt>Due date</dt><dd className={isOverdue(order) ? 'text-danger' : ''}>{formatDate(order.dueDate, { month: 'long', day: 'numeric', year: 'numeric' })}</dd></div><div><dt>Assigned staff</dt><dd>{staff ? <span className="staff-inline"><Avatar name={staff.name} color={staff.color} />{staff.name}</span> : 'Unassigned'}</dd></div></dl><p className="drawer-description">{order.description || 'No job description added.'}</p></section>
      <section className="drawer-section order-financial-section"><h3>Material POV · Price & payment</h3><div className="job-item-table-wrap"><table className="job-item-table material-item-table"><thead><tr><th>Quantity</th><th>Unit</th><th>Item</th><th>Unit price</th><th>Total</th></tr></thead><tbody>{lineItems.map((item, index) => { const unitPrice = Number(item.unitPrice ?? item.price ?? 0); return <tr key={index}><td>{item.quantity || 0}</td><td>{item.unit || '—'}</td><td>{item.item || item.service || '—'}</td><td>{formatMoney(unitPrice)}</td><td>{formatMoney((Number(item.quantity) || 0) * unitPrice)}</td></tr> })}</tbody></table></div><dl className="detail-list"><div><dt>Items subtotal</dt><dd>{formatMoney(order.price)}</dd></div><div><dt>Discount</dt><dd>{formatMoney(order.discount)}</dd></div><div><dt>VAT amount</dt><dd>{order.vatAmount == null ? '—' : formatMoney(order.vatAmount)}</dd></div><div><dt>Gross total</dt><dd>{formatMoney(order.total)}</dd></div><div><dt>Amount paid</dt><dd>{formatMoney(order.deposit)}</dd></div><div><dt>Balance due</dt><dd>{formatMoney(Math.max(0, order.total - Number(order.deposit || 0)))}</dd></div><div><dt>Payment status</dt><dd><span className={`payment-pill payment-${paymentStatus.toLowerCase()}`}>{paymentStatus}</span></dd></div><div><dt>Payment method</dt><dd>{order.paymentMethod || '—'}</dd></div></dl>{order.materialPov?.description && <p className="drawer-description">{order.materialPov.description}</p>}</section>
      <section className="drawer-section"><h3>Status timeline</h3><div className="timeline">{[...(order.history || [])].slice().reverse().map((entry, index) => <div className="timeline-entry" key={`${entry.date}-${index}`}><i /><div><strong>{entry.status}</strong><small>{entry.note || 'Status updated'} · {entry.user || 'Secretary'}</small><time>{formatDate(entry.date, { month: 'short', day: 'numeric', year: 'numeric' })}</time></div></div>)}</div></section>
      <section className="drawer-section"><div className="section-heading"><h3>Payment history</h3><span>{order.paymentHistory?.length || 0}</span></div>{(order.paymentHistory || []).map((entry, index) => <div className="history-row" key={`${entry.date}-${index}`}><span><strong>{formatMoney(entry.amount)}</strong><small>{entry.note} · {entry.method}</small></span><time>{formatDate(entry.date)}</time></div>)}{!order.paymentHistory?.length && <p className="muted">No payments recorded.</p>}<div className="record-payment"><input aria-label="Payment amount in whole pesos" type="number" min="1" step="1" placeholder="Amount in pesos" value={payment} onChange={(event) => setPayment(normalizeWholePesoInput(event.target.value))} /><button className="button button-small" onClick={addPayment}>Record payment</button></div></section>
      <section className="drawer-section"><h3>Internal notes</h3>{(order.notes || []).map((entry, index) => <p className="note-entry" key={index}>{entry.text}<small>{entry.author} · {formatDate(entry.date)}</small></p>)}<div className="note-compose"><textarea rows="2" placeholder="Add an internal note…" value={note} onChange={(event) => setNote(event.target.value)} /><button className="button button-small" onClick={addNote}>Add note</button></div></section>
      <section className="drawer-section"><h3>Files</h3>{order.files?.length ? order.files.map((file) => <div className="file-row" key={file}>▧ {file}</div>) : <p className="muted">No reference files attached.</p>}</section>
    </div>
    <footer className="drawer-actions"><button className="button button-quiet" onClick={() => window.print()}>Print</button><button className="button button-quiet" onClick={sendUpdate}>Send update</button><button className="button button-quiet" onClick={duplicate}>Duplicate</button>{!['Completed', 'Cancelled'].includes(order.status) && <button className="button button-danger" onClick={cancelOrder}>Cancel</button>}<button className="button button-primary" onClick={() => onEdit(order)}>Edit order</button></footer>
  </aside></div>
}

function SecretaryPageSkeleton({ page }) {
  const isDashboard = page === 'Dashboard'
  const isTablePage = ['Job Orders', 'Customers', 'Staff / Assignments', 'Schedule / Calendar', 'Reports'].includes(page)

  return (
    <div className={`content-page secretary-page-skeleton ${isDashboard ? 'is-dashboard' : ''}`} role="status" aria-label={`Loading ${page}`}>
      <div className="skeleton-page-header">
        <div>
          <span className="skeleton-block skeleton-eyebrow" />
          <span className="skeleton-block skeleton-title" />
          <span className="skeleton-block skeleton-subtitle" />
        </div>
        <span className="skeleton-block skeleton-action" />
      </div>

      {isDashboard && (
        <>
          <div className="skeleton-metrics">
            {[1, 2, 3, 4].map((item) => <div className="surface-card skeleton-metric" key={item}><span className="skeleton-block skeleton-label" /><span className="skeleton-block skeleton-value" /><span className="skeleton-block skeleton-note" /></div>)}
          </div>
          <div className="skeleton-dashboard-grid">
            <div className="surface-card skeleton-chart"><span className="skeleton-block skeleton-section-title" /><div className="skeleton-kanban">{[1, 2, 3, 4].map((item) => <span className="skeleton-block" key={item} />)}</div></div>
            <div className="surface-card skeleton-side"><span className="skeleton-block skeleton-section-title" /><span className="skeleton-block skeleton-row" /><span className="skeleton-block skeleton-row" /><span className="skeleton-block skeleton-row" /></div>
          </div>
        </>
      )}

      {isTablePage && (
        <>
          {!isDashboard && <div className="skeleton-metrics skeleton-metrics-small">
            {[1, 2, 3, 4].map((item) => <div className="surface-card skeleton-metric" key={item}><span className="skeleton-block skeleton-label" /><span className="skeleton-block skeleton-value" /></div>)}
          </div>}
          <div className="surface-card skeleton-table-card">
            <div className="skeleton-table-toolbar"><span className="skeleton-block skeleton-search" /><span className="skeleton-block skeleton-filter" /></div>
            <div className="skeleton-table">
              <div className="skeleton-table-head">{[1, 2, 3, 4, 5].map((item) => <span className="skeleton-block" key={item} />)}</div>
              {[1, 2, 3, 4, 5].map((row) => <div className="skeleton-table-row" key={row}>{[1, 2, 3, 4, 5].map((item) => <span className="skeleton-block" key={item} />)}</div>)}
            </div>
          </div>
        </>
      )}

      {!isDashboard && !isTablePage && (
        <div className="skeleton-dashboard-grid">
          <div className="surface-card skeleton-side"><span className="skeleton-block skeleton-section-title" /><span className="skeleton-block skeleton-row" /><span className="skeleton-block skeleton-row" /><span className="skeleton-block skeleton-row" /></div>
          <div className="surface-card skeleton-side"><span className="skeleton-block skeleton-section-title" /><span className="skeleton-block skeleton-row" /><span className="skeleton-block skeleton-row" /><span className="skeleton-block skeleton-row" /></div>
        </div>
      )}
      <span className="skeleton-screen-reader">Loading {page}</span>
    </div>
  )
}

export default function Dashboard() {
  const [workspace, setWorkspace] = useState(loadWorkspace)
  const workspaceRef = useRef(workspace)
  const remoteWorkspaceSnapshotRef = useRef(null)
  const [cloudReady, setCloudReady] = useState(!cloudEnabled())
  const [dashboardLoadError, setDashboardLoadError] = useState('')
  const [pageSkeletonVisible, setPageSkeletonVisible] = useState(true)
  const [page, setPageState] = useState(() => {
    const savedPage = sessionStorage.getItem(SECRETARY_PAGE_KEY)
    return SECRETARY_PAGES.includes(savedPage) ? savedPage : 'Dashboard'
  })
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('rgSimbulanTheme') === 'dark')
  const [notificationOpen, setNotificationOpen] = useState(false)
  const [readNotificationKeys, setReadNotificationKeys] = useState(() => new Set())
  const [profileOpen, setProfileOpen] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [modalOrder, setModalOrder] = useState(undefined)
  const [drawerOrderId, setDrawerOrderId] = useState('')
  const [activeFilter, setActiveFilter] = useState('all')
  const [toast, setToast] = useState('')
  const [role, setRole] = useState(() => cloudEnabled() ? '' : (sessionStorage.getItem('rgSimbulanUserRole') || 'secretary'))
  const [authReady, setAuthReady] = useState(!cloudEnabled())
  const [displayName, setDisplayName] = useState('Account')
  const [accountId, setAccountId] = useState('')
  const drawerOrder = workspace.orders.find((order) => order.id === drawerOrderId)
  const reminderDate = dateAfterDays(workspace.settings?.reminderDays ?? 2)
  const notificationOrders = workspace.orders.filter((order) => isOverdue(order) || (order.dueDate && order.dueDate <= reminderDate && order.status !== 'Completed' && order.status !== 'Cancelled') || (order.status !== 'Completed' && !order.assignedTo))
  const notificationItems = notificationOrders.map((order) => {
    const alert = isOverdue(order)
      ? 'Overdue'
      : order.dueDate && order.dueDate <= reminderDate
        ? order.dueDate === todayISO() ? 'Due today' : 'Due soon'
        : 'Needs assignment'
    return { order, alert, key: `${order.id}:${alert}` }
  })
  const visibleNotificationItems = notificationItems
  const unreadNotificationItems = visibleNotificationItems.filter(({ key }) => !readNotificationKeys.has(key))
  const markNotificationRead = (key) => setReadNotificationKeys((current) => new Set(current).add(key))
  const markAllNotificationsRead = () => setReadNotificationKeys((current) => new Set([...current, ...visibleNotificationItems.map(({ key }) => key)]))

  const setPage = (nextPage) => {
    setPageSkeletonVisible(true)
    setPageState(nextPage)
  }

  useEffect(() => {
    if (!cloudReady) return undefined
    const timer = window.setTimeout(() => setPageSkeletonVisible(false), 320)
    return () => window.clearTimeout(timer)
  }, [page, cloudReady])

  useEffect(() => { workspaceRef.current = workspace }, [workspace])
  useEffect(() => {
    sessionStorage.setItem(SECRETARY_PAGE_KEY, page)
  }, [page])
  useEffect(() => {
    if (!profileOpen && !notificationOpen) return undefined
    const handler = (event) => {
      if (!event.target.closest('.popover-anchor') && !event.target.closest('.sidebar-user')) {
        setProfileOpen(false)
        setNotificationOpen(false)
      }
    }
    document.addEventListener('pointerdown', handler)
    return () => document.removeEventListener('pointerdown', handler)
  }, [profileOpen, notificationOpen])
  useEffect(() => {
    if (!cloudEnabled() || !supabase) return undefined
    let active = true
    const clearStoredSession = () => {
      sessionStorage.removeItem(SESSION_KEY)
      sessionStorage.removeItem('rgSimbulanUserRole')
    }

    const verifyAccountRole = async () => {
      const { data: { user }, error } = await supabase.auth.getUser()
      if (!active) return
      if (error || !user) {
        clearStoredSession()
        window.location.replace('/')
        return
      }

      const verifiedRole = getUserAppRole(user)
      if (verifiedRole === 'admin') {
        sessionStorage.setItem(SESSION_KEY, 'active')
        sessionStorage.setItem('rgSimbulanUserRole', 'admin')
        window.location.replace('/src/admin/index.html')
        return
      }
      if (verifiedRole === 'staff') {
        sessionStorage.setItem(SESSION_KEY, 'active')
        sessionStorage.setItem('rgSimbulanUserRole', 'staff')
        window.location.replace('/src/staff/index.html')
        return
      }
      if (verifiedRole !== 'admin' && verifiedRole !== 'secretary') {
        clearStoredSession()
        await supabase.auth.signOut()
        window.location.replace('/')
        return
      }
      const accountStatus = await getAppAccountStatus(supabase, user)
      if (!accountStatus.isActive) {
        clearStoredSession()
        await supabase.auth.signOut()
        window.location.replace('/')
        return
      }

      sessionStorage.setItem(SESSION_KEY, 'active')
      sessionStorage.setItem('rgSimbulanUserRole', verifiedRole)
      setDisplayName(user.user_metadata?.display_name || user.user_metadata?.full_name || user.email?.split('@')[0] || 'Account')
      setAccountId(user.id)
      setRole(verifiedRole)
      setAuthReady(true)
    }

    verifyAccountRole().catch((error) => {
      console.error('Unable to verify Secretary workspace account:', error)
      if (!active) return
      clearStoredSession()
      window.location.replace('/')
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const switchedRole = getUserAppRole(session?.user)
      if (!active || !switchedRole || ['admin', 'secretary'].includes(switchedRole)) return
      clearStoredSession()
      window.location.replace(switchedRole === 'staff' ? '/src/staff/index.html' : '/')
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])
  useEffect(() => {
    let active = true
    let unsubscribe = () => { }
    if (!cloudEnabled() || !authReady || !['admin', 'secretary'].includes(role)) return undefined
    let receivedRealtimeWorkspace = false
    const applyCloudWorkspace = (cloudWorkspace) => {
      if (!active || !cloudWorkspace) return
      const nextWorkspace = reconcileCustomersWithOrders(cloudWorkspace)
      const serializedWorkspace = stableSerialize(nextWorkspace)
      if (serializedWorkspace === stableSerialize(workspaceRef.current)) return
      workspaceRef.current = nextWorkspace
      remoteWorkspaceSnapshotRef.current = serializedWorkspace
      setWorkspace(nextWorkspace)
    }
    const reportRealtimeError = (error) => {
      console.error('Realtime workspace subscription failed:', error)
      if (active) setToast('Live updates are unavailable. Check the Realtime migration and Supabase connection.')
    }
    const loadSharedWorkspace = async () => {
      try {
        try {
          const stopSubscription = await subscribeToCloudWorkspace((cloudWorkspace) => {
            receivedRealtimeWorkspace = true
            applyCloudWorkspace(cloudWorkspace)
          }, reportRealtimeError)
          if (active) unsubscribe = stopSubscription
          else stopSubscription()
        } catch (error) {
          reportRealtimeError(error)
        }
        if (!active) return
        const cloudWorkspace = await fetchCloudWorkspace()
        if (active) setDashboardLoadError('')
        if (!receivedRealtimeWorkspace && cloudWorkspace) applyCloudWorkspace(cloudWorkspace)
      } catch (error) {
        console.error('Failed to load shared cloud workspace:', error)
        if (active) setDashboardLoadError('Could not load the latest workspace data.')
        if (active) setToast(error?.code === '42501'
          ? error.message
          : 'Cloud data could not be loaded. Check the Supabase setup.')
      } finally {
        if (active) setCloudReady(true)
      }
    }
    loadSharedWorkspace()
    return () => {
      active = false
      unsubscribe()
    }
  }, [authReady, role])
  useEffect(() => {
    if (!authReady || !['admin', 'secretary'].includes(role)) return
    saveWorkspace(workspace)
    if (!cloudReady || !cloudEnabled()) return
    const serializedWorkspace = stableSerialize(workspace)
    if (remoteWorkspaceSnapshotRef.current === serializedWorkspace) {
      remoteWorkspaceSnapshotRef.current = null
      return
    }
    saveCloudWorkspace(workspace).catch((error) => {
      console.error('Failed to save cloud workspace:', error)
      setToast(error?.code === '42501'
        ? error.message
        : 'Cloud save failed. Check the Supabase setup; your changes are not saved.')
    })
  }, [workspace, cloudReady, authReady, role])
  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light'
    localStorage.setItem('rgSimbulanTheme', darkMode ? 'dark' : 'light')
  }, [darkMode])

  const visibleOrders = useMemo(() => {
    if (activeFilter === 'all') return workspace.orders
    if (activeFilter === 'open') return workspace.orders.filter((order) => !['Completed', 'Cancelled'].includes(order.status) && !order.isDraft)
    if (activeFilter === 'pending') return workspace.orders.filter((order) => ['New', 'Confirmed'].includes(order.status) && !order.isDraft)
    if (activeFilter === 'dueSoon') {
      const today = todayISO()
      return workspace.orders.filter((order) => !['Completed', 'Cancelled'].includes(order.status) && !isOverdue(order) && order.dueDate >= today && order.dueDate <= dateAfterDays(7))
    }
    if (activeFilter === 'progress') return workspace.orders.filter((order) => ['In Progress', 'Quality Check', 'Ready for Delivery'].includes(order.status))
    if (activeFilter === 'completedToday') return workspace.orders.filter((order) => order.status === 'Completed' && order.completedAt === todayISO())
    if (activeFilter === 'overdue') return workspace.orders.filter((order) => !order.isDraft && isOverdue(order))
    if (activeFilter === 'unpaid') return workspace.orders.filter((order) => !order.isDraft && order.total > order.deposit)
    if (activeFilter === 'revenue') return workspace.orders.filter((order) => !order.isDraft && order.createdAt?.startsWith(todayISO().slice(0, 7)))
    return workspace.orders.filter((order) => order.status === activeFilter)
  }, [activeFilter, workspace.orders])

  const addActivity = (message) => {
    setWorkspace((current) => ({ ...current, activity: [{ id: `act-${Date.now()}`, message, date: todayISO() }, ...current.activity] }))
  }

  const saveOrder = (order) => {
    if (order._delete) {
      setWorkspace((current) => ({ ...current, orders: current.orders.filter((entry) => entry.id !== order.id) }))
      setModalOrder(undefined)
      setToast('Order deleted.')
      return
    }
    const exists = workspace.orders.some((entry) => entry.id === order.id)
    const route = Array.isArray(order.assignedDepartments) ? order.assignedDepartments : []
    const canKeepCurrentDepartment = route.includes(order.currentDepartment)
    const initialDepartment = !order.isDraft && route.length && (!exists || !canKeepCurrentDepartment) ? route[0] : order.currentDepartment || ''
    const currentRouteIndex = route.indexOf(initialDepartment)
    const nextDepartment = order.status === 'Completed' ? route[currentRouteIndex + 1] : ''
    const isMovingToNextDepartment = Boolean(nextDepartment)
    const matchingCustomer = workspace.customers.find((customer) => customer.id === order.customerId || customerLookupKey(customer) === customerLookupKey({ name: order.customerName, email: order.customerEmail }))
    const customerId = order.customerId || matchingCustomer?.id || `cust-${Date.now()}`
    const savedOrder = { ...order, customerId, assignedSecretaryId: order.assignedSecretaryId || (role === 'secretary' ? accountId : ''), currentDepartment: isMovingToNextDepartment ? nextDepartment : initialDepartment, status: isMovingToNextDepartment ? 'Pending' : order.status, completedAt: isMovingToNextDepartment ? '' : order.completedAt, completedDepartments: order.status === 'Completed' ? [...new Set([...(order.completedDepartments || []), initialDepartment])] : (order.completedDepartments || []) }
    setWorkspace((current) => reconcileCustomersWithOrders({ ...current, orders: exists ? current.orders.map((entry) => entry.id === order.id ? savedOrder : entry) : [savedOrder, ...current.orders] }))
    addActivity(`${order.number} ${isMovingToNextDepartment ? `completed ${initialDepartment} and moved to ${nextDepartment}` : exists ? 'updated' : order.isDraft ? 'saved as draft' : `created and routed to ${initialDepartment || 'an unassigned department'}`} by ${displayName}`)
    setModalOrder(undefined)
    setDrawerOrderId('')
    setToast(exists ? 'Order updated.' : order.isDraft ? 'Draft saved.' : 'Job order created.')
  }

  const updateOrder = (order, message) => {
    const updated = { ...order }
    setWorkspace((current) => ({ ...current, orders: current.orders.map((entry) => entry.id === order.id ? updated : entry) }))
    addActivity(`${order.number}: ${message} by ${displayName}`)
  }

  const cancelOrder = (order, reason) => {
    if (['Completed', 'Cancelled'].includes(order.status)) return
    updateOrder({
      ...order,
      status: 'Cancelled',
      cancelReason: reason,
      history: [...(order.history || []), { status: 'Cancelled', user: displayName, date: todayISO(), note: `Order cancelled: ${reason}` }],
    }, 'Order cancelled')
    setToast(`${order.number} cancelled.`)
  }

  const updateStatus = (id, status) => {
    const order = workspace.orders.find((entry) => entry.id === id)
    if (!order || order.status === status) return
    const route = Array.isArray(order.assignedDepartments) ? order.assignedDepartments : []
    const nextDepartment = status === 'Completed' ? route[route.indexOf(order.currentDepartment) + 1] : ''
    const isMovingToNextDepartment = Boolean(nextDepartment)
    const nextStatus = isMovingToNextDepartment ? 'Pending' : status
    const updated = { ...order, status: nextStatus, currentDepartment: isMovingToNextDepartment ? nextDepartment : order.currentDepartment, isDraft: false, completedAt: status === 'Completed' && !isMovingToNextDepartment ? todayISO() : '', completedDepartments: status === 'Completed' ? [...new Set([...(order.completedDepartments || []), order.currentDepartment])] : (order.completedDepartments || []), history: [...(order.history || []), { status: nextStatus, user: displayName, date: todayISO(), note: isMovingToNextDepartment ? `${order.currentDepartment} completed; routed to ${nextDepartment}` : 'Status changed' }] }
    setWorkspace((current) => ({ ...current, orders: current.orders.map((entry) => entry.id === id ? updated : entry) }))
    addActivity(`${order.number} ${isMovingToNextDepartment ? `moved from ${order.currentDepartment} to ${nextDepartment}` : `marked ${status}`} by ${displayName}`)
    setToast(isMovingToNextDepartment ? `${order.number} moved to ${nextDepartment}.` : `${order.number} marked ${status}.`)
  }

  const updateMany = (ids, changes, description) => {
    setWorkspace((current) => ({ ...current, orders: current.orders.map((order) => ids.includes(order.id) ? { ...order, ...changes, history: changes.status ? [...(order.history || []), { status: changes.status, user: displayName, date: todayISO(), note: description }] : order.history } : order) }))
    addActivity(`${ids.length} orders ${description.toLowerCase()} by ${displayName}`)
    setToast(`${ids.length} orders updated.`)
  }

  const addCustomer = (customer) => {
    setWorkspace((current) => ({ ...current, customers: [...current.customers, customer] }))
    setToast('Customer added.')
  }

  const saveSettings = (settings) => {
    setWorkspace((current) => ({ ...current, settings }))
    addActivity(`Workspace settings updated by ${displayName}`)
    setToast('Settings saved.')
  }

  const newOrder = (order = null) => {
    setDrawerOrderId('')
    const savedOrder = order?.id ? workspace.orders.find((entry) => entry.id === order.id) : null
    setModalOrder(savedOrder || order || null)
  }

  const openFilteredOrders = (filter) => {
    setActiveFilter(filter)
    if (filter === 'all') setSearchTerm('')
    setPage('Job Orders')
  }

  const logout = async () => {
    if (cloudEnabled()) await import('../lib/supabase').then(({ supabase }) => supabase?.auth.signOut())
    sessionStorage.removeItem(SESSION_KEY)
    sessionStorage.removeItem('rgSimbulanUserRole')
    window.location.replace('/')
  }

  if (cloudEnabled() && !authReady) {
    return <BrandLoading />
  }

  if (role === 'staff') {
    window.location.replace('/src/staff/index.html')
    return null
  }

  if (sessionStorage.getItem(SESSION_KEY) !== 'active') {
    window.location.replace('/')
    return null
  }

  return (
    <div className={`dashboard-shell secretary-shell ${mobileNavOpen ? 'mobile-nav-open' : ''} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`} data-theme={darkMode ? 'dark' : 'light'}>
      {mobileNavOpen && <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
      <aside className="app-sidebar">
        <a className="brand-lockup" href="#dashboard" onClick={(event) => { event.preventDefault(); setPage('Dashboard') }}><img src={logo} alt="Simbulan Industries Philippines, Inc." /><strong>Secretary Management</strong></a>
        <button className="sidebar-collapse-toggle" type="button" aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!sidebarCollapsed} onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={sidebarCollapsed ? 'm9 18 6-6-6-6' : 'm15 18-6-6 6-6'} /></svg></button>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="primary-nav" aria-label="Main navigation">
          {NAV_ITEMS.map(([label, icon]) => <button key={label} className={`nav-link ${page === label || (label === 'Create Order' && modalOrder !== undefined) ? 'nav-active' : ''}`} onClick={() => { setMobileNavOpen(false); if (label === 'Create Order') { newOrder(); return } setPage(label); setActiveFilter('all') }}><Icon>{icon}</Icon><span>{label}</span></button>)}
        </nav>
        <div className="sidebar-bottom"><div className="help-card"><span>Need a hand?</span><small>Check your order workflow guide.</small><button onClick={() => setToast('Workflow guide will be available soon.')}>Open guide <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg></button></div><button className="sidebar-user" onClick={() => setProfileOpen((value) => !value)}><Avatar name={displayName} /><span><strong>{displayName}</strong><small>{role === 'admin' ? 'Administrator' : 'Secretary'}</small></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></button></div>
      </aside>
      <main className="dashboard-main">
        <header className="topbar">
          <button className="mobile-menu" aria-label="Open navigation" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen((value) => !value)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg></button>
          <div className="breadcrumb"><span>Workspace</span><b>/</b><strong>{page}</strong></div>
          <div className="topbar-actions">
            <div className="popover-anchor"><button className="top-icon-button notification-button" aria-label={`${unreadNotificationItems.length} unread notifications`} onClick={() => setNotificationOpen((value) => !value)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>{unreadNotificationItems.length > 0 && <i>{Math.min(unreadNotificationItems.length, 9)}</i>}</button>{notificationOpen && <div className="popover notification-popover"><strong>Notifications</strong><small>{unreadNotificationItems.length} unread order alerts</small>{visibleNotificationItems.slice(0, 5).map(({ order, alert, key }) => {
              const label = order.number || 'Job order'
              const isRead = readNotificationKeys.has(key)
              return <div className={`notification-entry ${isRead ? 'is-read' : 'is-unread'}`} key={key}>
                <button className="notification-item-open" type="button" onClick={() => { markNotificationRead(key); setDrawerOrderId(order.id); setNotificationOpen(false) }}><span className="notification-dot" /><span className="notification-item-copy">{alert}<small>{label} · {order.customerName || 'Customer not set'}</small></span></button>
              </div>
            })}{!visibleNotificationItems.length && <p>You're all caught up.</p>}<button className="notification-view-all" type="button" onClick={() => { setPage('Notifications'); setNotificationOpen(false) }}>View all notifications</button></div>}</div>
            <div className="popover-anchor"><button className="profile-button" onClick={() => setProfileOpen((value) => !value)}><Avatar name={displayName} /><span><strong>{displayName}</strong><small>{role === 'admin' ? 'Admin' : 'Secretary'}</small></span></button>{profileOpen && <div className="popover profile-popover"><strong>{displayName}</strong><small>{role === 'admin' ? 'Administrator' : 'Secretary account'}</small><button className={`profile-theme-toggle ${darkMode ? 'is-on' : ''}`} aria-label={`Switch to ${darkMode ? 'light' : 'dark'} mode`} title={`Switch to ${darkMode ? 'light' : 'dark'} mode`} onClick={() => setDarkMode((value) => !value)}><span>Appearance</span><span className="theme-symbol" aria-hidden="true">{darkMode ? <svg viewBox="0 0 24 24"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z" /></svg> : <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>}</span></button><button onClick={() => { setPage('Settings'); setProfileOpen(false) }}>Account settings</button><button onClick={logout}>Sign out</button></div>}</div>
          </div>
        </header>
        <div className="page-content">
          <div key={page} className="page-transition">
            {!cloudReady || pageSkeletonVisible
              ? <SecretaryPageSkeleton page={page} />
              : page === 'Dashboard'
                ? <DashboardPage workspace={workspace} loading={!cloudReady} error={dashboardLoadError} onFilter={openFilteredOrders} onOpenOrder={(order) => setDrawerOrderId(order.id)} onNewOrder={() => newOrder()} onMoveStatus={updateStatus} />
                : page === 'Job Orders'
                  ? <OrdersPage workspace={{ ...workspace, orders: visibleOrders }} onOpenOrder={(order) => setDrawerOrderId(order.id)} onEditOrder={newOrder} onCancelOrder={cancelOrder} onUpdateOrders={updateMany} />
                  : <GenericPage
                    page={page}
                    workspace={workspace}
                    onOpenOrder={(order) => setDrawerOrderId(order.id)}
                    onEditOrder={newOrder}
                    role={role}
                    onSaveSettings={saveSettings}
                    notificationItems={visibleNotificationItems}
                    notificationReadKeys={readNotificationKeys}
                    onMarkNotificationRead={markNotificationRead}
                    onMarkAllNotificationsRead={markAllNotificationsRead}
                  />}
          </div>
        </div>
      </main>
      {modalOrder !== undefined && <OrderModal key={modalOrder?.id || 'new-order'} order={modalOrder} workspace={workspace} role={role} onClose={() => setModalOrder(undefined)} onSave={saveOrder} onAddCustomer={addCustomer} />}
      {drawerOrder && <OrderDrawer order={drawerOrder} workspace={workspace} role={role} onClose={() => setDrawerOrderId('')} onEdit={(order) => newOrder(order)} onUpdateOrder={updateOrder} />}
      <AppAlert message={toast} tone={toast.toLowerCase().includes('failed') || toast.toLowerCase().includes('unable') ? 'error' : 'success'} onClose={() => setToast('')} />
    </div>
  )
}
