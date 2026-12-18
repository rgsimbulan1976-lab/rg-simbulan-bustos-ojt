import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import logo from '../viber_image_2026-12-01_13-03-53-342.webp'
import { supabase } from '../lib/supabase'
import {
  acceptStaffStep,
  completeStaffStep,
  fetchMyStaffData,
  fetchStaffQueue,
  fetchStaffStepDetails,
  fetchStaffWorkspaceData,
  markAllStaffNotificationsRead,
  markStaffNotificationsRead,
  startStaffStep,
  resumeStaffStep,
  subscribeToMyStaffData,
  subscribeToStaffQueue,
  uploadStaffProofs,
} from '../lib/staffStore'
import { getAppAccountStatus, getUserAppRole } from '../lib/appRole'
import { getStaffDashboardMetrics, getStaffJobOrderOverview, getStaffScheduleOrders } from '../lib/staffDashboardMetrics'
import BrandLoading from '../shared/BrandLoading'
import AppAlert from '../shared/AppAlert'
import DateRangePicker from '../shared/DateRangePicker'
import '../secretary/dashboard.css'
import './staff.css'

const SESSION_KEY = 'rgSimbulanSecretarySession'

function getInitials(name = '') {
  return name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()
}

function formatDueDate(value) {
  if (!value) return 'No due date'
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function formatCreatedDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function formatRelativeTime(value) {
  const timestamp = new Date(value).getTime()
  if (!Number.isFinite(timestamp)) return 'Unknown time'
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`
  if (seconds < 2592000) return `${Math.floor(seconds / 604800)}w ago`
  if (seconds < 31536000) return `${Math.floor(seconds / 2592000)}mo ago`
  return `${Math.floor(seconds / 31536000)}y ago`
}

function getStaffActivityMessage(activity, userId) {
  const details = activity.details || {}
  const step = activity.order?.steps?.find(({ id }) => id === activity.order_step_id)
  const department = details.department
    || details.department_name
    || step?.department?.name
    || 'Production'
  const orderNumber = details.order_number || activity.order?.number || 'Job Order'
  const actor = activity.user_id === userId ? 'You' : details.staff_name || 'Staff'
  const messages = {
    step_started: `${actor} started ${department} on ${orderNumber}`,
    step_accepted: `${actor} accepted ${department} for ${orderNumber}`,
    step_completed: `${actor} completed ${department} on ${orderNumber}`,
    step_submitted_for_review: `${actor} submitted ${department} for review on ${orderNumber}`,
    step_approved: `${department} was approved for ${orderNumber}`,
    step_rejected: `${department} was sent back for redo on ${orderNumber}`,
    step_paused: `${actor} paused ${department} on ${orderNumber}`,
    step_resumed: `${actor} resumed ${department} on ${orderNumber}`,
    step_became_pending: `${department} is ready on ${orderNumber}`,
    step_status_changed: `${department} status changed to ${details.current_status || 'updated'} on ${orderNumber}`,
    proof_uploaded: `${actor} added proof for ${department} on ${orderNumber}`,
    staff_reassigned: `Staff assignment changed for ${department} on ${orderNumber}`,
    redo_requested: `Redo requested for ${department} on ${orderNumber}`,
  }
  return messages[activity.action] || String(activity.action || 'Activity updated')
}

function groupStaffActivities(activities, userId) {
  const groups = []
  for (const activity of activities) {
    const description = getStaffActivityMessage(activity, userId)
    const groupKey = [
      activity.action,
      activity.order_step_id || activity.order_id || '',
      activity.user_id || '',
      activity.details?.current_status || '',
    ].join(':')
    const previous = groups[groups.length - 1]
    if (previous?.groupKey === groupKey) {
      previous.count += 1
      continue
    }
    groups.push({
      key: `${activity.id}:${groupKey}`,
      groupKey,
      description,
      count: 1,
      created_at: activity.created_at,
    })
  }
  return groups.slice(0, 6)
}

function downloadStaffReportCsv(rows) {
  const contents = `\uFEFF${rows.map((row) => row.map((value) => {
    let text = String(value ?? '')
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
    return `"${text.replace(/"/g, '""')}"`
  }).join(',')).join('\r\n')}`
  const url = URL.createObjectURL(new Blob([contents], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'staff-production-report.csv'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function isStepOverdue(step) {
  if (!step.order?.dueDate || ['Completed', 'Cancelled'].includes(step.order.status)) return false
  return String(step.order.dueDate).slice(0, 10) < getLocalDateKey()
}

function getStepStatusLabel(status) {
  if (status === 'Completed') return 'Served'
  return status || 'Pending'
}

function getStepStatusClass(status) {
  // 'Served' is the display label for 'Completed' — map it back for CSS class generation
  const canonical = status === 'Served' ? 'Completed' : status
  const normalizedStatus = String(canonical || 'Pending').toLowerCase().replace(/\s+/g, '-')
  return `staff-step-status staff-step-status-${normalizedStatus}`
}

function getLocalDateKey(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function StaffIcon({ name }) {
  const icons = {
    dashboard: <><rect x="3.5" y="3.5" width="7" height="7" rx="1" /><rect x="13.5" y="3.5" width="7" height="7" rx="1" /><rect x="3.5" y="13.5" width="7" height="7" rx="1" /><rect x="13.5" y="13.5" width="7" height="7" rx="1" /></>,
    orders: <><path d="M6 3.5h12v17H6zM9 3.5v4h6v-4M9 11h6M9 15h6" /></>,
    schedule: <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01" /></>,
    notifications: <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></>,
    queue: <><path d="M5 5h14M5 10h14M5 15h9" /><circle cx="18" cy="16" r="3" /><path d="M18 14.5V16l1.2.8" /></>,
    active: <><circle cx="12" cy="12" r="8" /><path d="M12 7v5l3 2" /></>,
    completed: <path d="m5 12 4.2 4.2L19 6.5" />,
    due: <><path d="M12 3.5 21 20.5H3z" /><path d="M12 9v4M12 16h.01" /></>,
    search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 4 4" /></>,
    activity: <><circle cx="12" cy="12" r="8" /><path d="M12 7v5h4" /></>,
    reports: <><path d="M4 20V4M4 20h17M8 16v-4h3v4M14 16V8h3v8M20 16V5" /></>,
    redo: <><path d="M19 8V4l-3 3a7 7 0 1 0 2 8" /><path d="M19 4v4h-4" /></>,
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true">{icons[name] || icons.dashboard}</svg>
}

function StaffStatusPie({ counts, total, onSelect }) {
  const segments = [
    { label: 'Served', count: counts.completed, filter: 'completed', color: '#278054' },
    { label: 'In progress', count: counts.active, filter: 'in-progress', color: '#3d83bb' },
    { label: 'Pending', count: counts.pending, filter: 'pending', color: '#dfac44' },
    { label: 'Paused', count: counts.paused, filter: 'paused', color: '#a77a38' },
    { label: 'Needs redo', count: counts.needsRedo, filter: 'needs-redo', color: '#c95c58' },
  ].filter(({ count }) => count > 0)
  const circumference = 2 * Math.PI * 42
  let offset = 0

  return (
    <section className="staff-chart-card" aria-labelledby="staff-status-chart-heading">
      <h3 id="staff-status-chart-heading">Assigned steps by status</h3>
      <div className="staff-status-chart-content">
        <svg viewBox="0 0 120 120" role="img" aria-label={segments.map(({ label, count }) => `${label}: ${count}`).join(', ')}>
          <circle className="staff-status-chart-track" cx="60" cy="60" r="42" />
          {segments.map(({ label, count, color }) => {
            const length = count / total * circumference
            const dashOffset = offset
            offset += length
            return (
              <circle
                key={label}
                className="staff-status-chart-segment"
                cx="60"
                cy="60"
                r="42"
                stroke={color}
                style={{
                  '--staff-segment-length': length,
                  '--staff-segment-gap': circumference - length,
                }}
                strokeDasharray={`${length} ${circumference - length}`}
                strokeDashoffset={-dashOffset}
              />
            )
          })}
          <text x="60" y="57" textAnchor="middle" className="staff-status-chart-total">{total}</text>
          <text x="60" y="72" textAnchor="middle" className="staff-status-chart-label">steps</text>
        </svg>
        <div className="staff-status-chart-legend">
          {segments.map(({ label, count, filter, color }) => (
            <button type="button" key={label} onClick={() => onSelect(filter)}>
              <i style={{ backgroundColor: color }} aria-hidden="true" />
              <span>{label}</span><strong>{count}</strong>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

function StaffCompletionGraph({ days }) {
  const max = Math.max(1, ...days.map(({ count }) => count))

  return (
    <section className="staff-chart-card" aria-labelledby="staff-completion-graph-heading">
      <div className="staff-chart-heading">
        <h3 id="staff-completion-graph-heading">Steps completed</h3>
        <span>Last 7 days</span>
      </div>
      <svg className="staff-completion-graph" viewBox="0 0 420 180" role="img" aria-label={days.map(({ date, count }) => `${date}: ${count} completed`).join(', ')}>
        <line x1="12" y1="140" x2="408" y2="140" />
        {days.map(({ date, label, count }, index) => {
          const height = count ? Math.max(5, count / max * 100) : 0
          const x = 26 + index * 56
          return (
            <g key={date}>
              <title>{date}: {count} {count === 1 ? 'step' : 'steps'} completed</title>
              <rect x={x} y={140 - height} width="32" height={height} rx="5" />
              {count > 0 && <text x={x + 16} y={132 - height} textAnchor="middle" className="staff-completion-graph-count">{count}</text>}
              <text x={x + 16} y="162" textAnchor="middle">{label}</text>
            </g>
          )
        })}
      </svg>
    </section>
  )
}

function StaffProfileQueueList({
  rows,
  filterScope,
  activeCount,
  doneCount,
  queueLoading,
  queueError,
  onRetry,
  search,
  onSearch,
  statusFilter,
  onStatusFilter,
  onAccept,
  onOpen,
  acceptingStepId,
  staffActive,
  onClear,
}) {
  const usesLiveQueue = statusFilter !== 'completed'
  const selectedStatusLabel = {
    pending: 'Pending',
    'in-progress': 'In progress',
    paused: 'Paused',
    'needs-redo': 'Needs redo',
    overdue: 'Overdue',
  }[statusFilter]

  return (
    <>
      <div className="staff-profile-list-toolbar">
        <div className="staff-process-filters" role="group" aria-label={`Filter ${filterScope} processes`}>
          <button className={statusFilter === 'active' ? 'is-active' : ''} type="button" aria-pressed={statusFilter === 'active'} onClick={() => onStatusFilter('active')}>Active<b>{activeCount}</b></button>
          <button className={statusFilter === 'completed' ? 'is-active' : ''} type="button" aria-pressed={statusFilter === 'completed'} onClick={() => onStatusFilter('completed')}>Served<b>{doneCount}</b></button>
        </div>
        <div className="staff-profile-list-controls">
          {selectedStatusLabel && (
            <button className="staff-profile-filter-reset" type="button" onClick={() => onStatusFilter('active')} aria-label={`Clear ${selectedStatusLabel} filter`}>
              {selectedStatusLabel} <span aria-hidden="true">×</span>
            </button>
          )}
          <label className="search-field staff-queue-search">
            <span className="staff-search-icon"><StaffIcon name="search" /></span>
            <input aria-label="Search assigned steps" type="search" value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Search job order, customer or product" />
          </label>
        </div>
      </div>
      {queueLoading && usesLiveQueue ? (
        <div className="staff-profile-empty" role="status">Loading department queue…</div>
      ) : queueError && usesLiveQueue ? (
        <div className="staff-profile-empty" role="alert"><strong>We couldn’t load your queue.</strong><p>{queueError}</p><button className="button button-primary" type="button" onClick={onRetry}>Try again</button></div>
      ) : rows.length ? (
        <div className="table-scroll staff-queue-table-scroll">
          <table className="data-table staff-queue-table" aria-label="Production steps in your queue">
            <thead>
              <tr>
                <th scope="col">Job order</th>
                <th scope="col">Workstation</th>
                <th scope="col">Customer</th>
                <th scope="col">Product / Service</th>
                <th scope="col">Due date</th>
                <th scope="col">Priority</th>
                <th scope="col">Status</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((step) => {
                const progressStatus = step.paused_at != null ? 'Paused' : step.status
                return (
                  <tr key={step.id}>
                    <td data-label="Job order"><strong>{step.order.number || 'Job Order'}</strong></td>
                    <td data-label="Workstation">
                      <span className="staff-queue-step-chip">{step.department?.name || 'Department'}</span>
                      {step.status === 'Needs Redo' && step.reject_reason && <small className="staff-queue-rejection">Secretary feedback: {step.reject_reason}</small>}
                    </td>
                    <td data-label="Customer">{step.order.customerName || 'Customer not specified'}</td>
                    <td data-label="Product / Service">{step.order.service || 'Service not specified'}</td>
                    <td data-label="Due date">{formatDueDate(step.order.dueDate)}</td>
                    <td data-label="Priority">{step.order.priority || 'Normal'}</td>
                    <td data-label="Status"><span className={getStepStatusClass(progressStatus)}>{getStepStatusLabel(progressStatus)}</span></td>
                    <td data-label="Action">
                      {step.status === 'Pending' && !step.assigned_staff_id ? (
                        <button className="button button-small staff-queue-open" data-progress={progressStatus} type="button" disabled={!staffActive || Boolean(acceptingStepId)} onClick={() => onAccept(step.id)}>{acceptingStepId === step.id ? 'Accepting…' : 'Start Work'}</button>
                      ) : (
                        <button className="button button-small staff-queue-open" data-progress={progressStatus} type="button" onClick={() => onOpen(step.id)}>
                          {step.status === 'Completed' ? 'View Job Order' : step.paused_at != null ? 'Resume work' : step.status === 'In Progress' ? 'Continue step' : step.status === 'Needs Redo' ? 'Open redo' : 'Open step'}
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="staff-profile-empty">
          <strong>No steps match this department and status.</strong>
          <p>Try another filter or check a different department.</p>
          <button className="button button-secondary" type="button" onClick={onClear}>Clear filters</button>
        </div>
      )}
    </>
  )
}

const STAFF_NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { id: 'orders', label: 'Job Orders', icon: 'orders' },
  { id: 'schedule', label: 'Schedule', icon: 'schedule' },
  { id: 'queue', label: 'My Queue', icon: 'queue' },
  { id: 'reports', label: 'Reports', icon: 'reports' },
]
const STAFF_PAGE_KEY = 'rgSimbulanStaffPage'

function StaffApp() {
  const [staffData, setStaffData] = useState(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [realtimeMessage, setRealtimeMessage] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [notificationOpen, setNotificationOpen] = useState(false)
  const [dismissedNotificationKeys, setDismissedNotificationKeys] = useState(() => new Set())
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('rgSimbulanTheme') === 'dark')
  const [activePage, setActivePage] = useState(() => {
    const savedPage = sessionStorage.getItem(STAFF_PAGE_KEY)
    return STAFF_NAV_ITEMS.some((item) => item.id === savedPage) ? savedPage : 'dashboard'
  })
  const [queue, setQueue] = useState([])
  const [queueLoading, setQueueLoading] = useState(true)
  const [queueError, setQueueError] = useState('')
  const [acceptingStepId, setAcceptingStepId] = useState('')
  const [queueActionError, setQueueActionError] = useState('')
  const [queueActionMessage, setQueueActionMessage] = useState('')
  const [workspaceData, setWorkspaceData] = useState({ orders: [], activities: [], notifications: [] })
  const [workspaceLoading, setWorkspaceLoading] = useState(true)
  const [workspaceError, setWorkspaceError] = useState('')
  const [departmentFilter, setDepartmentFilter] = useState('all')
  const [queueSearch, setQueueSearch] = useState('')
  const [queueStatusFilter, setQueueStatusFilter] = useState('active')
  const [staffDetailTab, setStaffDetailTab] = useState('all')
  const [orderSearch, setOrderSearch] = useState('')
  const [orderStatusFilter, setOrderStatusFilter] = useState('all')
  const [orderDepartmentFilter, setOrderDepartmentFilter] = useState('all')
  const [orderFromDate, setOrderFromDate] = useState('')
  const [orderToDate, setOrderToDate] = useState('')
  const [orderSortBy, setOrderSortBy] = useState('dueDate')
  const [isOrderFilterMenuOpen, setIsOrderFilterMenuOpen] = useState(false)
  const [draftOrderFilters, setDraftOrderFilters] = useState({
    status: 'all',
    department: 'all',
    fromDate: '',
    toDate: '',
    sortBy: 'dueDate',
  })
  const orderFilterMenuRef = useRef(null)
  const [orderPage, setOrderPage] = useState(1)
  const [scheduleStatusFilter, setScheduleStatusFilter] = useState('All')
  const [notificationFilter, setNotificationFilter] = useState('all')
  const [notificationError, setNotificationError] = useState('')
  const [reportFromDate, setReportFromDate] = useState('')
  const [reportToDate, setReportToDate] = useState('')
  const [reportDepartmentFilter, setReportDepartmentFilter] = useState('all')
  const [reportGenerated, setReportGenerated] = useState(false)
  const [selectedStepId, setSelectedStepId] = useState('')
  const [stepDetails, setStepDetails] = useState(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [actionError, setActionError] = useState('')
  const [actionMessage, setActionMessage] = useState('')
  const [actionPending, setActionPending] = useState(false)
  const [selectedFiles, setSelectedFiles] = useState([])
  const [confirmStartWorkStepId, setConfirmStartWorkStepId] = useState('')

  const loadStaffData = useCallback(async () => {
    try {
      const data = await fetchMyStaffData()
      if (!data) {
        window.location.replace('/')
        return
      }
      const role = getUserAppRole(data.user)
      if (role === 'admin') {
        window.location.replace('/src/admin/index.html')
        return
      }
      if (role === 'secretary') {
        window.location.replace('/src/secretary/index.html')
        return
      }
      if (role !== 'staff') {
        window.location.replace('/')
        return
      }
      const accountStatus = await getAppAccountStatus(supabase, data.user)
      if (!accountStatus.isActive) {
        await supabase.auth.signOut()
        window.location.replace('/')
        return
      }
      setStaffData(data)
      setErrorMessage('')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to load your staff account.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  const refreshQueue = useCallback(async (showLoading = false) => {
    if (showLoading) setQueueLoading(true)
    try {
      const data = await fetchStaffQueue()
      setQueue(data)
      setQueueError('')
    } catch (error) {
      setQueueError(error instanceof Error ? error.message : 'Unable to load your production queue.')
    } finally {
      if (showLoading) setQueueLoading(false)
    }
  }, [])

  const refreshWorkspaceData = useCallback(async (showLoading = false) => {
    if (showLoading) setWorkspaceLoading(true)
    try {
      const data = await fetchStaffWorkspaceData()
      setWorkspaceData(data)
      setWorkspaceError('')
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : 'Unable to load your assigned Job Orders.')
    } finally {
      if (showLoading) setWorkspaceLoading(false)
    }
  }, [])

  const refreshStepDetails = useCallback(async (stepId) => {
    if (!stepId) return
    try {
      const data = await fetchStaffStepDetails(stepId)
      setStepDetails(data)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to refresh this production step.')
    }
  }, [])

  async function handleAcceptQueueStep(stepId) {
    setAcceptingStepId(stepId)
    setQueueActionError('')
    setQueueActionMessage('')
    try {
      await acceptStaffStep(stepId)
      await Promise.all([refreshQueue(), refreshWorkspaceData()])
      await openStep(stepId)
      setActionMessage('Job Order accepted. Review the details before you start work.')
      setQueueActionMessage('Step accepted. It will appear in Job Orders after the list refreshes.')
    } catch (error) {
      setQueueActionError(error instanceof Error ? error.message : 'Unable to accept this Job Order.')
    } finally {
      setAcceptingStepId('')
    }
  }

  async function markNotificationRead(notificationId) {
    setNotificationError('')
    try {
      await markStaffNotificationsRead([notificationId])
      setWorkspaceData((current) => ({
        ...current,
        notifications: current.notifications.map((notification) => (
          notification.id === notificationId ? { ...notification, is_read: true } : notification
        )),
      }))
    } catch (error) {
      setNotificationError(error instanceof Error ? error.message : 'Unable to mark this notification as read.')
    }
  }

  async function markAllNotificationsRead() {
    if (!unreadNotificationCount) return
    setNotificationError('')
    try {
      const readIds = new Set(await markAllStaffNotificationsRead())
      setWorkspaceData((current) => ({
        ...current,
        notifications: current.notifications.map((notification) => (
          readIds.has(notification.id) ? { ...notification, is_read: true } : notification
        )),
      }))
    } catch (error) {
      setNotificationError(error instanceof Error ? error.message : 'Unable to mark notifications as read.')
    }
  }

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light'
    localStorage.setItem('rgSimbulanTheme', darkMode ? 'dark' : 'light')
  }, [darkMode])

  useEffect(() => {
    if (!profileOpen && !notificationOpen) return undefined
    const handler = (event) => {
      if (!event.target.closest('.popover-anchor')) {
        setProfileOpen(false)
        setNotificationOpen(false)
      }
    }
    document.addEventListener('pointerdown', handler)
    return () => document.removeEventListener('pointerdown', handler)
  }, [profileOpen, notificationOpen])

  useEffect(() => {
    sessionStorage.setItem(STAFF_PAGE_KEY, activePage)
  }, [activePage])

  useEffect(() => {
    if (sessionStorage.getItem(SESSION_KEY) !== 'active') {
      window.location.replace('/')
      return undefined
    }
    loadStaffData()
    return undefined
  }, [loadStaffData])

  useEffect(() => {
    const userId = staffData?.user?.id
    if (!userId) return undefined

    let refreshTimeout
    const unsubscribe = subscribeToMyStaffData(
      userId,
      () => {
        window.clearTimeout(refreshTimeout)
        refreshTimeout = window.setTimeout(loadStaffData, 100)
      },
      (error) => setRealtimeMessage(error instanceof Error ? error.message : 'Realtime updates are unavailable.'),
    )
    return () => {
      window.clearTimeout(refreshTimeout)
      unsubscribe()
    }
  }, [loadStaffData, staffData?.user?.id])

  useEffect(() => {
    if (!staffData?.profile?.user_id) return undefined
    if (!staffData.profile.is_active) {
      setQueue([])
      setQueueLoading(false)
      return undefined
    }

    refreshQueue(true)
    refreshWorkspaceData(true)
    let refreshTimeout
    const refresh = () => {
      window.clearTimeout(refreshTimeout)
      refreshTimeout = window.setTimeout(() => {
        refreshQueue()
        refreshWorkspaceData()
        if (selectedStepId) refreshStepDetails(selectedStepId)
      }, 150)
    }
    const unsubscribe = subscribeToStaffQueue(
      refresh,
      (error) => setRealtimeMessage(error instanceof Error ? error.message : 'Live updates are unavailable.'),
    )
    const pollingTimer = window.setInterval(() => {
      refreshQueue()
      refreshWorkspaceData()
      if (selectedStepId) refreshStepDetails(selectedStepId)
    }, 15000)

    return () => {
      window.clearTimeout(refreshTimeout)
      window.clearInterval(pollingTimer)
      unsubscribe()
    }
  }, [refreshQueue, refreshStepDetails, refreshWorkspaceData, selectedStepId, staffData?.profile?.user_id, staffData?.profile?.is_active])

  const departmentQueue = useMemo(() => (
    departmentFilter === 'all'
      ? queue
      : queue.filter((step) => step.department_id === departmentFilter)
  ), [departmentFilter, queue])

  const visibleQueue = useMemo(() => {
    const search = queueSearch.trim().toLowerCase()
    return departmentQueue.filter((step) => !search || [
      step.order.number,
      step.order.customerName,
      step.order.service,
      step.department?.name,
      step.sequence,
    ].some((value) => String(value ?? '').toLowerCase().includes(search)))
  }, [departmentQueue, queueSearch])

  const workspaceOrderRows = useMemo(() => (
    workspaceData.orders.flatMap((order) => order.steps.map((step) => ({ order, step })))
  ), [workspaceData.orders])
  const staffAnalytics = useMemo(
    () => getStaffDashboardMetrics(workspaceOrderRows, staffData?.user?.id),
    [staffData?.user?.id, workspaceOrderRows],
  )
  const staffOrderRows = staffAnalytics.assignedRows
  const dashboardCounts = staffAnalytics.dashboardCounts
  const staffOrderOverview = useMemo(
    () => getStaffJobOrderOverview(staffOrderRows),
    [staffOrderRows],
  )

  const assignedQueueRows = useMemo(() => {
    const search = queueSearch.trim().toLowerCase()
    return staffOrderRows
      .filter(({ order, step }) => (
        (departmentFilter === 'all' || step.department_id === departmentFilter)
        && (!search || [
          order.number,
          order.customerName,
          order.service,
          step.department?.name,
          step.sequence,
        ].some((value) => String(value ?? '').toLowerCase().includes(search)))
      ))
      .map(({ order, step }) => ({ ...step, order }))
  }, [departmentFilter, queueSearch, staffOrderRows])

  // All completed steps for the current search term, ignoring department filter
  // (department filtering for completed is done per-panel at render time)
  const completedQueueRows = useMemo(() => {
    const search = queueSearch.trim().toLowerCase()
    return staffOrderRows
      .filter(({ order, step }) => (
        step.status === 'Completed'
        && (!search || [
          order.number,
          order.customerName,
          order.service,
          step.department?.name,
          step.sequence,
        ].some((value) => String(value ?? '').toLowerCase().includes(search)))
      ))
      .map(({ order, step }) => ({ ...step, order }))
  }, [queueSearch, staffOrderRows])

  const visibleQueueRows = useMemo(() => {
    if (queueStatusFilter === 'active') return visibleQueue
    if (queueStatusFilter === 'completed') return assignedQueueRows.filter((step) => step.status === 'Completed')
    if (queueStatusFilter === 'pending') {
      return [
        ...visibleQueue.filter((step) => step.status === 'Pending'),
        ...assignedQueueRows.filter((step) => step.status === 'Locked'),
      ]
    }
    if (queueStatusFilter === 'in-progress') return visibleQueue.filter((step) => step.status === 'In Progress' && step.paused_at == null)
    if (queueStatusFilter === 'paused') return visibleQueue.filter((step) => step.status === 'In Progress' && step.paused_at != null)
    if (queueStatusFilter === 'needs-redo') return visibleQueue.filter((step) => step.status === 'Needs Redo')
    if (queueStatusFilter === 'overdue') return visibleQueue.filter((step) => isStepOverdue(step))
    return []
  }, [assignedQueueRows, queueStatusFilter, visibleQueue])

  const staffReportRows = useMemo(() => staffOrderRows.filter(({ order, step }) => (
    (!reportFromDate || order.dueDate >= reportFromDate)
    && (!reportToDate || order.dueDate <= reportToDate)
    && (reportDepartmentFilter === 'all' || step.department_id === reportDepartmentFilter)
  )), [reportDepartmentFilter, reportFromDate, reportToDate, staffOrderRows])
  const reportScopeDescription = [
    reportFromDate ? `Due from ${formatDueDate(reportFromDate)}` : '',
    reportToDate ? `Due to ${formatDueDate(reportToDate)}` : '',
    reportDepartmentFilter === 'all'
      ? 'All handled departments'
      : staffData?.departments.find((department) => department.id === reportDepartmentFilter)?.name || 'Selected department',
  ].filter(Boolean).join(' · ')

  const staffNotificationItems = useMemo(() => {
    const today = getLocalDateKey()
    const reminderDate = new Date()
    reminderDate.setDate(reminderDate.getDate() + 3)
    const reminderDateKey = getLocalDateKey(reminderDate)
    return workspaceData.orders.flatMap((order) => {
      if (['Completed', 'Cancelled'].includes(order.status)) return []
      const needsRedoStep = order.steps.find((step) => step.status === 'Needs Redo')
      const isOverdue = order.dueDate && order.dueDate < today
      const isDueToday = order.dueDate === today
      const isDueSoon = order.dueDate && order.dueDate > today && order.dueDate <= reminderDateKey
      if (!needsRedoStep && !isOverdue && !isDueToday && !isDueSoon) return []
      const alert = needsRedoStep ? 'Needs redo' : isOverdue ? 'Overdue' : isDueToday ? 'Due today' : 'Due soon'
      const detail = needsRedoStep?.department?.name
        ? `${order.number || 'Job order'} · ${needsRedoStep.department.name}`
        : `${order.number || 'Job order'} · ${order.customerName || 'Customer not set'}`
      return [{ order, alert, detail, key: `${order.id}:${alert}` }]
    })
  }, [workspaceData.orders])
  const visibleStaffNotificationItems = staffNotificationItems.filter(({ key }) => !dismissedNotificationKeys.has(key))
  const staffInboxItems = useMemo(() => {
    const notifications = workspaceData.notifications.map((notification) => ({
      ...notification,
      source: 'notification',
      is_read: notification.is_read,
      category: /announcement|notice|update/i.test(notification.message)
        ? 'Announcement'
        : /assign|job order|step/i.test(notification.message)
          ? 'Assignment'
          : 'System',
      detail: notification.order?.number || '',
    }))
    const activities = workspaceData.activities
      .filter((activity) => !workspaceData.notifications.some((notification) => (
        notification.order_step_id === activity.order_step_id
        && notification.created_at === activity.created_at
      )))
      .map((activity) => {
        const action = activity.action.replaceAll('_', ' ')
        return {
          ...activity,
          id: `activity-${activity.id}`,
          message: `${action}${activity.details?.department ? ` · ${activity.details.department}` : ''}`,
          is_read: true,
          source: 'activity',
          category: 'Job order',
          detail: activity.details?.order_number || activity.order?.number || '',
        }
      })
    return [...notifications, ...activities].sort((left, right) => (
      new Date(right.created_at).getTime() - new Date(left.created_at).getTime()
    ))
  }, [workspaceData.activities, workspaceData.notifications])
  const unreadNotificationCount = workspaceData.notifications.filter((notification) => !notification.is_read).length
  const visibleInboxItems = notificationFilter === 'unread'
    ? staffInboxItems.filter((item) => !item.is_read)
    : staffInboxItems
  const recentActivities = useMemo(
    () => groupStaffActivities(workspaceData.activities, staffData?.user?.id),
    [staffData?.user?.id, workspaceData.activities],
  )

  const filteredOrderRows = useMemo(() => {
    const search = orderSearch.trim().toLowerCase()
    return staffOrderRows.filter(({ order, step }) => {
      const matchesSearch = !search || [
        order.number,
        order.customerName,
        order.service,
        step.department?.name || '',
        ...order.items.map((item) => item.item || ''),
      ].some((value) => String(value).toLowerCase().includes(search))
      const matchesStatus = orderStatusFilter === 'all'
        || step.status === orderStatusFilter
        || (orderStatusFilter === 'Overdue' && isStepOverdue({ ...step, order }))
      const matchesDepartment = orderDepartmentFilter === 'all' || step.department_id === orderDepartmentFilter
      const matchesDateRange = (!orderFromDate && !orderToDate)
        || (Boolean(order.dueDate)
          && (!orderFromDate || order.dueDate >= orderFromDate)
          && (!orderToDate || order.dueDate <= orderToDate))
      return matchesSearch
        && matchesStatus
        && matchesDepartment
        && matchesDateRange
    }).sort((left, right) => {
      if (orderSortBy === 'status') {
        return String(left.step.status || '').localeCompare(String(right.step.status || ''), undefined, { numeric: true, sensitivity: 'base' })
      }
      if (orderSortBy === 'number') {
        const leftNumber = String(left.order.number || '').match(/(\d+)$/)?.[1]
        const rightNumber = String(right.order.number || '').match(/(\d+)$/)?.[1]
        if (leftNumber && rightNumber) return Number(leftNumber) - Number(rightNumber)
      }
      const leftValue = orderSortBy === 'createdAt' ? left.order.createdOn : left.order[orderSortBy]
      const rightValue = orderSortBy === 'createdAt' ? right.order.createdOn : right.order[orderSortBy]
      if (!leftValue) return rightValue ? 1 : 0
      if (!rightValue) return -1
      return String(leftValue).localeCompare(String(rightValue), undefined, { numeric: true, sensitivity: 'base' })
    })
  }, [orderDepartmentFilter, orderFromDate, orderSearch, orderSortBy, orderStatusFilter, orderToDate, staffOrderRows])

  const orderPageSize = 10
  const orderPages = Math.max(1, Math.ceil(filteredOrderRows.length / orderPageSize))
  const visibleOrderPage = Math.min(orderPage, orderPages)
  const visibleOrderRows = filteredOrderRows.slice((visibleOrderPage - 1) * orderPageSize, visibleOrderPage * orderPageSize)

  useEffect(() => {
    setOrderPage(1)
  }, [orderDepartmentFilter, orderFromDate, orderSearch, orderSortBy, orderStatusFilter, orderToDate])

  useEffect(() => {
    if (!isOrderFilterMenuOpen) return undefined
    const closeMenu = (event) => {
      if (event.type === 'keydown' && event.key === 'Escape') setIsOrderFilterMenuOpen(false)
      if (event.type === 'pointerdown' && !orderFilterMenuRef.current?.contains(event.target)) setIsOrderFilterMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeMenu)
    document.addEventListener('keydown', closeMenu)
    return () => {
      document.removeEventListener('pointerdown', closeMenu)
      document.removeEventListener('keydown', closeMenu)
    }
  }, [isOrderFilterMenuOpen])

  const openOrderFilterMenu = () => {
    setDraftOrderFilters({
      status: orderStatusFilter,
      department: orderDepartmentFilter,
      fromDate: orderFromDate,
      toDate: orderToDate,
      sortBy: orderSortBy,
    })
    setIsOrderFilterMenuOpen(true)
  }

  const applyOrderFilters = () => {
    setOrderStatusFilter(draftOrderFilters.status)
    setOrderDepartmentFilter(draftOrderFilters.department)
    setOrderFromDate(draftOrderFilters.fromDate)
    setOrderToDate(draftOrderFilters.toDate)
    setOrderSortBy(draftOrderFilters.sortBy)
    setIsOrderFilterMenuOpen(false)
  }

  const resetOrderFilters = () => {
    const clearedFilters = {
      status: 'all',
      department: 'all',
      fromDate: '',
      toDate: '',
      sortBy: 'dueDate',
    }
    setDraftOrderFilters(clearedFilters)
    setOrderStatusFilter(clearedFilters.status)
    setOrderDepartmentFilter(clearedFilters.department)
    setOrderFromDate(clearedFilters.fromDate)
    setOrderToDate(clearedFilters.toDate)
    setOrderSortBy(clearedFilters.sortBy)
  }

  const scheduleOrders = useMemo(
    () => getStaffScheduleOrders(staffOrderRows),
    [staffOrderRows],
  )

  const scheduleStatusTotals = ['All', 'Active', 'Pending', 'Served'].map((status) => [
    status,
    status === 'All' ? scheduleOrders.length : scheduleOrders.filter((order) => order.scheduleStatus === status).length,
  ])
  const visibleScheduleOrders = scheduleStatusFilter === 'All'
    ? scheduleOrders
    : scheduleOrders.filter((order) => order.scheduleStatus === scheduleStatusFilter)

  function openQueueFilter(filter) {
    setQueueStatusFilter(filter)
    setDepartmentFilter('all')
    setStaffDetailTab('all')
    setQueueSearch('')
    setActivePage('queue')
  }

  const pageDetails = {
    dashboard: ['Dashboard', 'A quick view of your assigned Job Orders and work due soon.'],
    orders: ['Job orders', 'Search, filter, and track orders assigned to your departments.'],
    schedule: ['Schedule & deadlines', 'Upcoming assigned work and due dates at a glance.'],
    notifications: ['Notifications', 'Announcements and updates about your assigned Job Orders.'],
    queue: ['My Queue', 'Work assigned to your departments, prioritized by urgency and due date.'],
    reports: ['Reports', 'Generate a quick report of your assigned production steps.'],
  }
  const selectedStepStatus = stepDetails?.step.status
  const selectedStepStarted = ['In Progress', 'Completed'].includes(selectedStepStatus)
  const selectedStepCompleted = selectedStepStatus === 'Completed'
  const submittingSelectedStep = actionPending && selectedStepStatus === 'In Progress'

  const selectedFilePreviews = useMemo(() => selectedFiles.map((file) => ({
    file,
    url: URL.createObjectURL(file),
  })), [selectedFiles])

  useEffect(() => () => {
    selectedFilePreviews.forEach(({ url }) => URL.revokeObjectURL(url))
  }, [selectedFilePreviews])

  async function openStep(stepId) {
    setSelectedStepId(stepId)
    setStepDetails(null)
    setActionError('')
    setActionMessage('')
    setSelectedFiles([])
    setDetailsLoading(true)
    try {
      setStepDetails(await fetchStaffStepDetails(stepId))
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to open this production step.')
    } finally {
      setDetailsLoading(false)
    }
  }

  function closeStep() {
    setSelectedStepId('')
    setStepDetails(null)
    setActionError('')
    setActionMessage('')
    setSelectedFiles([])
  }

  async function handleStartStep() {
    if (!stepDetails) return
    setActionPending(true)
    setActionError('')
    setActionMessage('')
    try {
      await startStaffStep(stepDetails.step.id)
      await Promise.all([refreshQueue(), refreshStepDetails(stepDetails.step.id)])
      setActionMessage('Work started. Add at least one proof photo before completing this step.')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to start this production step.')
    } finally {
      setActionPending(false)
    }
  }

  async function handleCompleteStep() {
    if (!stepDetails) return
    setActionPending(true)
    setActionError('')
    setActionMessage('')
    try {
      if (selectedFiles.length) {
        await uploadStaffProofs({
          ownerId: stepDetails.step.owner_id,
          orderId: stepDetails.step.order_id,
          stepId: stepDetails.step.id,
          userId: stepDetails.user.id,
          files: selectedFiles,
        })
        setSelectedFiles([])
      }
      await completeStaffStep(stepDetails.step.id)
      await Promise.all([refreshQueue(), refreshStepDetails(stepDetails.step.id)])
      setActionMessage('Step completed. The next department can start now.')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to complete this production step.')
    } finally {
      setActionPending(false)
    }
  }

  async function handleResumeStep() {
    if (!stepDetails) return
    setActionPending(true)
    setActionError('')
    setActionMessage('')
    try {
      await resumeStaffStep(stepDetails.step.id)
      await Promise.all([refreshQueue(), refreshStepDetails(stepDetails.step.id)])
      setActionMessage('Work resumed. Active processing time is being recorded.')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to resume this production step.')
    } finally {
      setActionPending(false)
    }
  }

  async function handleSignOut() {
    setIsSigningOut(true)
    const { error } = await supabase.auth.signOut()
    if (error) {
      setErrorMessage(error.message)
      setIsSigningOut(false)
      return
    }
    sessionStorage.removeItem(SESSION_KEY)
    sessionStorage.removeItem('rgSimbulanUserRole')
    window.location.replace('/')
  }

  const staffAlert = [
    [queueActionError, setQueueActionError, 'error'],
    [queueActionMessage, setQueueActionMessage, 'success'],
    [notificationError, setNotificationError, 'error'],
    [actionError, setActionError, 'error'],
    [actionMessage, setActionMessage, 'success'],
  ].find(([message]) => Boolean(message))

  if (isLoading) return <BrandLoading />

  return (
    <div className={`dashboard-shell ${mobileNavOpen ? 'mobile-nav-open' : ''} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`} data-theme={darkMode ? 'dark' : 'light'}>
      {mobileNavOpen && <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
      <aside className="app-sidebar">
        <a className="brand-lockup" href="#my-queue" onClick={(event) => event.preventDefault()}>
          <img src={logo} alt="Simbulan Industries Philippines, Inc." />
          <strong>Staff Workspace</strong>
        </a>
        <button
          className="sidebar-collapse-toggle"
          type="button"
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!sidebarCollapsed}
          onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={sidebarCollapsed ? 'm9 18 6-6-6-6' : 'm15 18-6-6 6-6'} /></svg>
        </button>
        <div className="sidebar-label">STAFF</div>
        <nav className="primary-nav" aria-label="Staff navigation">
          {STAFF_NAV_ITEMS.map((item) => (
            <button
              className={`nav-link ${activePage === item.id ? 'nav-active' : ''}`}
              type="button"
              aria-current={activePage === item.id ? 'page' : undefined}
              key={item.id}
              onClick={() => {
                if (item.id === 'queue') {
                  setStaffDetailTab('all')
                  setDepartmentFilter('all')
                }
                setActivePage(item.id)
                setMobileNavOpen(false)
              }}
            >
              <span className="icon"><StaffIcon name={item.icon} /></span>
              <span>{item.label}</span>
              {item.id === 'notifications' && unreadNotificationCount > 0 && (
                <i className="nav-count">{Math.min(unreadNotificationCount, 99)}</i>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card">
            <span>Need an update?</span>
            <small>Your Admin or Secretary manages your department assignments.</small>
          </div>
        </div>
      </aside>

      <main className="dashboard-main">
        <header className="topbar">
          <button
            className="mobile-menu"
            type="button"
            aria-label="Open navigation"
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen((open) => !open)}
          >
            ☰
          </button>
          <div className="breadcrumb"><span>Staff</span><b>/</b><strong>{pageDetails[activePage]?.[0] || 'Dashboard'}</strong></div>
          <div className="topbar-actions">
            {staffData?.profile && (
              <div className="popover-anchor">
                <button className="top-icon-button notification-button" type="button" aria-label={`${unreadNotificationCount + visibleStaffNotificationItems.length} notifications`} aria-expanded={notificationOpen} onClick={() => setNotificationOpen((open) => !open)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
                  {unreadNotificationCount + visibleStaffNotificationItems.length > 0 && (
                    <i>{unreadNotificationCount + visibleStaffNotificationItems.length > 9 ? '9+' : unreadNotificationCount + visibleStaffNotificationItems.length}</i>
                  )}
                </button>
                {notificationOpen && (
                  <div className="popover notification-popover">
                    <strong>Notifications</strong>
                    <small>{workspaceError || (workspaceLoading ? 'Loading notifications...' : `${unreadNotificationCount} unread · ${visibleStaffNotificationItems.length} deadline alerts`)}</small>
                    {staffInboxItems.filter((item) => item.source === 'notification' && !item.is_read).slice(0, 3).map((item) => (
                      <div className="notification-entry" key={item.id}>
                        <button className="notification-item-open" type="button" onClick={() => { setActivePage('notifications'); setNotificationOpen(false) }}>
                          <span className="notification-dot" /><span className="notification-item-copy">{item.message}<small>{item.detail}</small></span>
                        </button>
                      </div>
                    ))}
                    {visibleStaffNotificationItems.slice(0, 5).map(({ order, alert, detail, key }) => (
                      <div className="notification-entry" key={key}>
                        <button className="notification-item-open" type="button" onClick={() => { setActivePage(alert === 'Needs redo' ? 'queue' : 'orders'); setNotificationOpen(false) }}>
                          <span className="notification-dot" /><span className="notification-item-copy">{alert}<small>{detail}</small></span>
                        </button>
                        <button className="notification-dismiss" type="button" aria-label={`Dismiss ${alert.toLowerCase()} alert for ${order.number || 'job order'}`} onClick={() => setDismissedNotificationKeys((current) => new Set(current).add(key))}>×</button>
                      </div>
                    ))}
                    {!workspaceLoading && !workspaceError && staffInboxItems.filter((item) => item.source === 'notification' && !item.is_read).length === 0 && visibleStaffNotificationItems.length === 0 && unreadNotificationCount === 0 && <p>You're all caught up.</p>}
                    <button className="notification-view-all" type="button" onClick={() => { setActivePage('notifications'); setNotificationOpen(false) }}>View all notifications</button>
                  </div>
                )}
              </div>
            )}
            {staffData?.profile && (
              <div className="popover-anchor">
                <button className="profile-button staff-profile-button" type="button" onClick={() => setProfileOpen((open) => !open)}>
                  <span className="avatar">{getInitials(staffData.profile.display_name)}</span>
                  <span>
                    <strong>{staffData.profile.display_name}</strong>
                    <small>Staff</small>
                  </span>
                </button>
                {profileOpen && (
                  <div className="popover profile-popover">
                    <strong>{staffData.profile.display_name}</strong>
                    <small>{staffData.profile.email}</small>
                    <button
                      className={`profile-theme-toggle ${darkMode ? 'is-on' : ''}`}
                      type="button"
                      onClick={() => setDarkMode((current) => !current)}
                    >
                      <span>Appearance</span>
                      <span className="theme-symbol" aria-hidden="true">{darkMode ? '◐' : '☼'}</span>
                    </button>
                    <button type="button" onClick={handleSignOut} disabled={isSigningOut}>
                      {isSigningOut ? 'Signing out…' : 'Sign out'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        <div className="page-content">
          <div className="page-transition">
            <section className="content-page" aria-labelledby="staff-page-heading">
              {errorMessage ? (
                <div className="surface-card staff-state-card staff-error" role="alert">
                  <strong>We couldn’t load your staff workspace.</strong>
                  <span>{errorMessage}</span>
                  <button className="button button-primary" type="button" onClick={loadStaffData}>Try again</button>
                </div>
              ) : !staffData?.profile ? (
                <div className="surface-card staff-state-card">
                  <strong>Your staff profile is not set up yet.</strong>
                  <span>Ask your Admin or Secretary to run the staff setup migration and check your account assignment.</span>
                </div>
              ) : (
                <>
                  {activePage !== 'dashboard' && activePage !== 'queue' && (
                    <div className="page-header">
                      <div>
                        <p className="eyebrow">{activePage === 'orders' ? 'ORDER MANAGEMENT' : activePage === 'schedule' ? 'PLANNING' : 'STAFF WORKSPACE'}</p>
                        <h1 id="staff-page-heading">{pageDetails[activePage]?.[0] || 'Dashboard'}</h1>
                        <p className="muted">{pageDetails[activePage]?.[1]}</p>
                      </div>
                      {['queue', 'orders'].includes(activePage) && (
                        <button
                          className="button button-secondary"
                          type="button"
                          onClick={() => { refreshQueue(true); refreshWorkspaceData(true) }}
                          disabled={queueLoading || workspaceLoading}
                        >
                          {queueLoading || workspaceLoading ? 'Refreshing…' : 'Refresh data'}
                        </button>
                      )}
                    </div>
                  )}

                  {realtimeMessage && (
                    <div className="surface-card staff-live-warning" role="status">
                      Live updates are unavailable; the queue will still refresh every 15 seconds. {realtimeMessage}
                    </div>
                  )}

                  {activePage === 'dashboard' ? (
                    workspaceLoading ? (
                      <div className="dashboard-page dashboard-page-balanced" aria-label="Loading dashboard" aria-busy="true">
                        <div className="welcome-row">
                          <div><p className="eyebrow">OVERVIEW</p><h1>Loading your dashboard…</h1></div>
                        </div>
                        <div className="overview-metrics">
                          {[1, 2, 3, 4].map((item) => <div className="surface-card staff-dashboard-skeleton" key={item} />)}
                        </div>
                        <div className="primary-workspace-grid">
                          <div className="surface-card staff-dashboard-skeleton" />
                        </div>
                      </div>
                    ) : workspaceError ? (
                      <div className="surface-card staff-state-card staff-error" role="alert">
                        <strong>We couldn’t load your dashboard.</strong>
                        <span>{workspaceError}</span>
                        <button className="button button-primary" type="button" onClick={() => refreshWorkspaceData(true)}>Try again</button>
                      </div>
                    ) : (
                      <div className="dashboard-page dashboard-page-balanced staff-dashboard-page">
                        <div className="welcome-row">
                          <div>
                            <p className="eyebrow">OVERVIEW</p>
                            <h1>Welcome back, {staffData.profile.display_name}</h1>
                            <p className="muted">Here’s your assigned production work at a glance.</p>
                          </div>
                          <button
                            className="button button-secondary"
                            type="button"
                            onClick={() => { refreshQueue(true); refreshWorkspaceData(true) }}
                            disabled={queueLoading || workspaceLoading}
                          >
                            {queueLoading || workspaceLoading ? 'Refreshing…' : 'Refresh data'}
                          </button>
                        </div>

                        <section className="kpi-strip" aria-label="Staff workflow summary">
                          <div className="overview-metrics">
                            <button className="metric-card" type="button" onClick={() => setActivePage('orders')}>
                              <span className="metric-icon"><StaffIcon name="orders" /></span>
                              <span className="metric-copy"><span>Assigned orders</span><strong>{dashboardCounts.assignedOrders}</strong><small>Assigned to your staff account</small></span>
                              <span className="metric-arrow" aria-hidden="true">↗</span>
                            </button>
                            <button className="metric-card metric-card-blue" type="button" onClick={() => { setActivePage('queue'); setQueueStatusFilter('active') }}>
                              <span className="metric-icon metric-blue"><StaffIcon name="active" /></span>
                              <span className="metric-copy"><span>Active steps</span><strong>{dashboardCounts.activeSteps}</strong><small>Pending, active, or redo</small></span>
                              <span className="metric-arrow" aria-hidden="true">↗</span>
                            </button>
                            <button className="metric-card" type="button" onClick={() => openQueueFilter('completed')}>
                              <span className="metric-icon"><StaffIcon name="completed" /></span>
                              <span className="metric-copy"><span>Steps completed today</span><strong>{dashboardCounts.completedToday}</strong><small>Your assigned work</small></span>
                              <span className="metric-arrow" aria-hidden="true">↗</span>
                            </button>
                            <button className="metric-card metric-card-amber" type="button" onClick={() => openQueueFilter('overdue')}>
                              <span className="metric-icon metric-amber"><StaffIcon name="due" /></span>
                              <span className="metric-copy"><span>Due today / overdue</span><strong>{dashboardCounts.dueToday} / {dashboardCounts.overdue}</strong><small>Open assigned steps</small></span>
                              <span className="metric-arrow" aria-hidden="true">↗</span>
                            </button>
                          </div>
                        </section>

                        <section className="surface-card staff-workload-overview" aria-labelledby="staff-workload-heading">
                          <div className="section-heading">
                            <div><p className="eyebrow">YOUR WORKLOAD</p><h2 id="staff-workload-heading">Analytics</h2></div>
                          </div>
                          {staffAnalytics.total ? (
                            <div className="staff-workload-content">
                              <div className="staff-workload-progress">
                                <div className="staff-workload-progress-heading">
                                  <strong>{Math.round(staffAnalytics.counts.completed / staffAnalytics.total * 100)}%</strong>
                                  <span>Steps completed</span>
                                </div>
                                <progress
                                  value={staffAnalytics.counts.completed}
                                  max={staffAnalytics.total}
                                  aria-label="Assigned steps completed"
                                />
                                <small>{staffAnalytics.counts.completed} of {staffAnalytics.total} assigned steps completed</small>
                              </div>
                              <div className="staff-workload-highlights">
                                <div><span>Completed this week</span><strong>{staffAnalytics.completedThisWeek}</strong></div>
                                <button type="button" onClick={() => openQueueFilter('completed')}>
                                  <span>Total served</span><strong>{staffAnalytics.counts.completed}</strong>
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="staff-workload-empty">Your work overview will appear when a step is assigned to you.</p>
                          )}
                          {staffAnalytics.total > 0 && (
                            <div className="staff-workload-charts">
                              <StaffStatusPie
                                counts={staffAnalytics.counts}
                                total={staffAnalytics.total}
                                onSelect={openQueueFilter}
                              />
                              <StaffCompletionGraph days={staffAnalytics.dailyCompletionCounts} />
                            </div>
                          )}
                        </section>

                        {workspaceError && <div className="surface-card staff-live-warning" role="alert">Some dashboard information could not be refreshed: {workspaceError}</div>}

                        <div className="primary-workspace-grid staff-dashboard-workspace">
                          <section className="dashboard-section pipeline-workspace" aria-labelledby="staff-priority-heading">
                            <div className="section-heading">
                              <div><p className="eyebrow">DEPARTMENT WORK</p><h2 id="staff-priority-heading">Department queue</h2></div>
                              <button className="button button-quiet" type="button" onClick={() => setActivePage('queue')}>View queue →</button>
                            </div>
                            {queue.slice(0, 5).length ? (
                              <div className="attention-list">
                                {queue.slice(0, 5).map((step) => {
                                  const overdue = isStepOverdue(step)
                                  const markClass = step.status === 'Needs Redo' || overdue
                                    ? 'mark-red'
                                    : step.status === 'Pending'
                                      ? 'mark-amber'
                                      : 'mark-blue'
                                  return (
                                    <button className="attention-item staff-priority-item" type="button" key={step.id} onClick={() => openStep(step.id)}>
                                      <span className={`attention-mark ${markClass}`} aria-hidden="true">{step.status === 'Needs Redo' ? '!' : overdue ? '!' : '◷'}</span>
                                      <span className="attention-copy">
                                        <strong>{step.status === 'Needs Redo' ? 'Needs redo' : `${step.status} step`}</strong>
                                        <small>{step.order.number} · {step.order.customerName || 'Customer'} · {step.department?.name || 'Department'}</small>
                                      </span>
                                      <span className="attention-right">{formatDueDate(step.order.dueDate)}<b>{step.order.service || 'Job Order'}</b></span>
                                    </button>
                                  )
                                })}
                              </div>
                            ) : (
                              <div className="empty-state">
                                <span className="empty-icon"><StaffIcon name="completed" /></span>
                                <strong>You’re all caught up</strong>
                                <p>No active steps are waiting in your assigned departments.</p>
                              </div>
                            )}
                          </section>

                          <aside className="surface-card attention-card attention-workspace staff-upcoming-panel" aria-labelledby="staff-due-heading">
                            <div className="section-heading">
                              <div><p className="eyebrow">UP NEXT</p><h2 id="staff-due-heading">Upcoming deadlines</h2></div>
                              <button className="button button-quiet" type="button" onClick={() => setActivePage('schedule')}>Schedule →</button>
                            </div>
                            {staffAnalytics.overdueSteps.length || staffAnalytics.upcomingSteps.length ? (
                              <div className="staff-deadline-groups">
                                {staffAnalytics.overdueSteps.length > 0 && (
                                  <section className="staff-deadline-group" aria-label="Overdue steps">
                                    <div className="staff-deadline-group-heading">
                                      <h3>Overdue</h3>
                                      <button className="button button-quiet staff-deadline-view-all" type="button" onClick={() => openQueueFilter('overdue')}>View all</button>
                                    </div>
                                    <div className="deadline-list">
                                      {staffAnalytics.overdueSteps.map((step) => (
                                        <button className="deadline-item staff-deadline-item staff-deadline-item-overdue" type="button" key={step.id} onClick={() => openStep(step.id)}>
                                          <span className="deadline-date"><b>{new Date(`${step.order.dueDate}T00:00:00`).getDate()}</b><small>{new Intl.DateTimeFormat('en', { month: 'short' }).format(new Date(`${step.order.dueDate}T00:00:00`))}</small></span>
                                          <span className="deadline-copy"><strong>{step.order.service || 'Job Order'}</strong><small>{step.order.number} · {step.order.customerName || 'Customer'} · {step.department?.name || 'Department'}</small></span>
                                          <span className="staff-deadline-overdue-label">Overdue</span>
                                        </button>
                                      ))}
                                    </div>
                                  </section>
                                )}
                                {staffAnalytics.upcomingSteps.length > 0 && (
                                  <section className="staff-deadline-group" aria-label="Upcoming steps">
                                    <h3>Upcoming</h3>
                                    <div className="deadline-list">
                                      {staffAnalytics.upcomingSteps.map((step) => {
                                        const due = new Date(`${step.order.dueDate}T00:00:00`)
                                        return (
                                          <button className="deadline-item staff-deadline-item" type="button" key={step.id} onClick={() => openStep(step.id)}>
                                            <span className="deadline-date"><b>{due.getDate()}</b><small>{new Intl.DateTimeFormat('en', { month: 'short' }).format(due)}</small></span>
                                            <span className="deadline-copy"><strong>{step.order.service || 'Job Order'}</strong><small>{step.order.number} · {step.order.customerName || 'Customer'} · {step.department?.name || 'Department'}</small></span>
                                            <span className={getStepStatusClass(step.paused_at != null ? 'Paused' : step.status)}>{getStepStatusLabel(step.paused_at != null ? 'Paused' : step.status)}</span>
                                          </button>
                                        )
                                      })}
                                    </div>
                                  </section>
                                )}
                              </div>
                            ) : (
                              <div className="empty-state">
                                <span className="empty-icon"><StaffIcon name="schedule" /></span>
                                <strong>No upcoming deadlines</strong>
                                <p>No assigned Job Orders have a due date coming up.</p>
                              </div>
                            )}
                          </aside>
                        </div>

                        <section className="surface-card activity-card" aria-labelledby="staff-activity-heading">
                          <div className="section-heading">
                            <div><p className="eyebrow">WORKFLOW</p><h2 id="staff-activity-heading">Recent activity</h2></div>
                          </div>
                          {recentActivities.length ? (
                            <div className="activity-feed">
                              {recentActivities.map((activity) => (
                                <div className="activity-item" key={activity.key}>
                                  <span className="activity-marker" aria-hidden="true" />
                                  <p>
                                    {activity.description}{activity.count > 1 ? ` · ${activity.count} updates` : ''}
                                    <small><time dateTime={activity.created_at}>{formatRelativeTime(activity.created_at)}</time></small>
                                  </p>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="empty-state">
                              <span className="empty-icon"><StaffIcon name="activity" /></span>
                              <strong>No recent activity</strong>
                              <p>Updates from your assigned work will appear here.</p>
                            </div>
                          )}
                        </section>
                      </div>
                    )
                  ) : activePage === 'orders' ? (
                    workspaceLoading ? (
                      <div className="staff-queue-list" aria-label="Loading Job Orders" aria-busy="true">
                        {[1, 2, 3].map((item) => <div className="surface-card staff-queue-skeleton" key={item} />)}
                      </div>
                    ) : workspaceError ? (
                      <div className="surface-card staff-state-card staff-error" role="alert">
                        <strong>We couldn’t load your Job Orders.</strong><span>{workspaceError}</span>
                        <button className="button button-primary" type="button" onClick={() => refreshWorkspaceData(true)}>Try again</button>
                      </div>
                    ) : (
                      <>
                        <section className="order-overview-grid" aria-label="Your Job Order overview">
                          <article className="order-overview-card total">
                            <span className="order-overview-icon"><StaffIcon name="orders" /></span>
                            <span>Assigned orders</span>
                            <strong>{staffOrderOverview.total}</strong>
                            <small>Job Orders with your steps</small>
                          </article>
                          <article className="order-overview-card progress">
                            <span className="order-overview-icon"><StaffIcon name="active" /></span>
                            <span>In progress</span>
                            <strong>{staffOrderOverview.inProgress}</strong>
                            <small>Work currently in production</small>
                          </article>
                          <article className="order-overview-card attention">
                            <span className="order-overview-icon"><StaffIcon name="due" /></span>
                            <span>Overdue</span>
                            <strong>{staffOrderOverview.overdue}</strong>
                            <small>Unfinished work past due</small>
                          </article>
                          <article className="order-overview-card completed">
                            <span className="order-overview-icon"><StaffIcon name="completed" /></span>
                            <span>Served</span>
                            <strong>{staffOrderOverview.completed}</strong>
                            <small>All your steps finished</small>
                          </article>
                        </section>
                        <section className="surface-card orders-page-card staff-orders-page" aria-label="Assigned Job Orders">
                          <div className="filter-toolbar">
                            <label className="search-field">
                              <span className="staff-search-icon"><StaffIcon name="search" /></span>
                              <input aria-label="Search assigned Job Orders" type="search" value={orderSearch} onChange={(event) => setOrderSearch(event.target.value)} placeholder="Search order, customer or service" />
                            </label>
                            <div className="order-sort-menu" ref={orderFilterMenuRef}>
                              <button
                                className="order-sort-trigger"
                                type="button"
                                aria-expanded={isOrderFilterMenuOpen}
                                aria-controls="staff-order-sort-panel"
                                onClick={() => isOrderFilterMenuOpen ? setIsOrderFilterMenuOpen(false) : openOrderFilterMenu()}
                              >
                                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16M7 12h10M10 17h4" /></svg>
                                <span>Sort &amp; filter</span>
                                <svg className="order-sort-chevron" aria-hidden="true" viewBox="0 0 24 24"><path d="m7 10 5 5 5-5" /></svg>
                              </button>
                              {isOrderFilterMenuOpen && (
                                <div className="order-sort-panel" id="staff-order-sort-panel">
                                  <label>Sort by
                                    <select aria-label="Sort assigned Job Orders" value={draftOrderFilters.sortBy} onChange={(event) => setDraftOrderFilters((current) => ({ ...current, sortBy: event.target.value }))}>
                                      <option value="dueDate">Due date</option>
                                      <option value="createdAt">Created</option>
                                      <option value="number">Order number</option>
                                      <option value="status">Status</option>
                                    </select>
                                  </label>
                                  <label>Status
                                    <select aria-label="Filter assigned Job Orders by status" value={draftOrderFilters.status} onChange={(event) => setDraftOrderFilters((current) => ({ ...current, status: event.target.value }))}>
                                      <option value="all">All statuses</option>
                                      {['Pending', 'In Progress', 'Needs Redo', 'Completed'].map((status) => <option value={status} key={status}>{status === 'Completed' ? 'Served' : status}</option>)}
                                      <option value="Overdue">Overdue</option>
                                    </select>
                                  </label>
                                  <label>Department
                                    <select aria-label="Filter assigned Job Orders by department" value={draftOrderFilters.department} onChange={(event) => setDraftOrderFilters((current) => ({ ...current, department: event.target.value }))}>
                                      <option value="all">All my departments</option>
                                      {staffData.departments.map((department) => <option value={department.id} key={department.id}>{department.name}</option>)}
                                    </select>
                                  </label>
                                  <DateRangePicker
                                    fromDate={draftOrderFilters.fromDate}
                                    toDate={draftOrderFilters.toDate}
                                    formatDate={formatDueDate}
                                    onChange={(nextFromDate, nextToDate) => setDraftOrderFilters((current) => ({
                                      ...current,
                                      fromDate: nextFromDate,
                                      toDate: nextToDate,
                                    }))}
                                  />
                                  <div className="order-sort-actions">
                                    <button className="button button-quiet" type="button" onClick={resetOrderFilters}>Reset</button>
                                    <button className="button button-primary" type="button" onClick={applyOrderFilters}>Apply</button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="bulk-toolbar">
                            <span>{filteredOrderRows.length} assigned department steps</span>
                          </div>
                          <div className="table-scroll staff-order-table-scroll">
                            <table className="data-table orders-table staff-orders-table">
                              <thead>
                                <tr>
                                  <th scope="col">Order #</th>
                                  <th scope="col">Customer</th>
                                  <th scope="col">Service / Job</th>
                                  <th scope="col">Due date</th>
                                  <th scope="col">Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                {visibleOrderRows.map(({ order, step }) => {
                                  const overdue = isStepOverdue({ ...step, order })
                                  return (
                                    <tr className={overdue ? 'order-row-overdue' : ''} key={step.id}>
                                      <td data-label="Order #"><button className="link-button staff-order-number" type="button" onClick={() => openStep(step.id)}>{order.number}</button></td>
                                      <td data-label="Customer">{order.customerName || 'Not specified'}</td>
                                      <td data-label="Service / Job">{order.service || order.items.map((item) => item.item).filter(Boolean).join(', ') || 'Job Order'}</td>
                                      <td
                                        data-label="Due date"
                                        className={step.status === 'Completed' ? 'staff-order-due-completed' : overdue ? 'text-danger' : ''}
                                      >
                                        {formatDueDate(order.dueDate)}
                                      </td>
                                      <td data-label="Status"><span className={getStepStatusClass(step.status)}>{getStepStatusLabel(step.status)}</span></td>
                                    </tr>
                                  )
                                })}
                                {!visibleOrderRows.length && (
                                  <tr>
                                    <td colSpan="7">
                                      <div className="empty-state">
                                        <span className="empty-icon"><StaffIcon name="search" /></span>
                                        <strong>{staffOrderRows.length ? 'No orders match these filters' : 'No accepted Job Orders yet'}</strong>
                                        <p>{staffOrderRows.length ? 'Try clearing some filters.' : 'Accept a pending Job Order from My Queue to add it here.'}</p>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                          <div className="pagination">
                            <span>Showing {filteredOrderRows.length ? (visibleOrderPage - 1) * orderPageSize + 1 : 0}–{Math.min(visibleOrderPage * orderPageSize, filteredOrderRows.length)} of {filteredOrderRows.length}</span>
                            <div>
                              <button className="button button-small" type="button" disabled={visibleOrderPage <= 1} onClick={() => setOrderPage(visibleOrderPage - 1)}>Previous</button>
                              <span>Page {visibleOrderPage} of {orderPages}</span>
                              <button className="button button-small" type="button" disabled={visibleOrderPage >= orderPages} onClick={() => setOrderPage(visibleOrderPage + 1)}>Next</button>
                            </div>
                          </div>
                        </section>
                      </>
                    )
                  ) : activePage === 'schedule' ? (
                    workspaceLoading ? (
                      <div className="surface-card staff-state-card" role="status">Loading your schedule…</div>
                    ) : workspaceError ? (
                      <div className="surface-card staff-state-card staff-error" role="alert">
                        <strong>We couldn’t load your schedule.</strong><span>{workspaceError}</span>
                        <button className="button button-primary" type="button" onClick={() => refreshWorkspaceData(true)}>Try again</button>
                      </div>
                    ) : (
                      <>
                        <div className="customer-filter-bar schedule-status-bar staff-schedule-status-bar" role="tablist" aria-label="Schedule status filters">
                          {scheduleStatusTotals.map(([status, total]) => (
                            <button
                              className={scheduleStatusFilter === status ? 'is-active' : ''}
                              key={status}
                              type="button"
                              role="tab"
                              aria-selected={scheduleStatusFilter === status}
                              onClick={() => setScheduleStatusFilter(status)}
                            >
                              {status}<b>{total}</b>
                            </button>
                          ))}
                        </div>
                        <div className="surface-card staff-schedule-list" role="table" aria-label="Scheduled Job Orders">
                          <div className="staff-schedule-header" role="row">
                            <span role="columnheader">Due date</span>
                            <span role="columnheader">Order #</span>
                            <span role="columnheader">Customer</span>
                            <span role="columnheader">Service / job</span>
                            <span role="columnheader">Status</span>
                            <span role="columnheader">Action</span>
                          </div>
                          {visibleScheduleOrders.map((order) => {
                            const isCompleted = order.scheduleStatus === 'Served'
                            const isOverdue = !isCompleted
                              && !['Completed', 'Cancelled'].includes(order.status)
                              && Boolean(order.dueDate)
                              && String(order.dueDate).slice(0, 10) < getLocalDateKey()
                            const rowStatus = isCompleted
                              ? 'Served'
                              : isOverdue
                                ? 'Overdue'
                                : order.scheduleStatus === 'Active'
                                  ? 'In Progress'
                                  : 'Pending'
                            const due = order.dueDate ? new Date(`${String(order.dueDate).slice(0, 10)}T00:00:00`) : null
                            const validDue = due && !Number.isNaN(due.getTime())
                            const service = order.service || order.items.map((item) => item.item).filter(Boolean).join(', ') || 'Service not specified'
                            const detail = order.description || order.items.map((item) => item.item).filter(Boolean).join(' · ')
                            return (
                              <div className="staff-schedule-row" role="row" key={order.id}>
                                <div className="staff-schedule-day" role="cell" aria-label={`Due ${formatDueDate(order.dueDate)}`}>
                                  {validDue ? (
                                    <><b>{due.getDate()}</b><small>{new Intl.DateTimeFormat('en', { month: 'short' }).format(due)}</small></>
                                  ) : <small>No date</small>}
                                </div>
                                <div role="cell">
                                  <button className="link-button staff-schedule-order-number" type="button" disabled={!order.scheduleStep} onClick={() => openStep(order.scheduleStep.id)}>
                                    {order.number || '—'}
                                  </button>
                                </div>
                                <div className="staff-schedule-customer" role="cell" title={order.customerName || 'Customer not specified'}>
                                  <strong>{order.customerName || 'Customer not specified'}</strong>
                                </div>
                                <div className="staff-schedule-info" role="cell" title={service}>
                                  <strong>{service}</strong>
                                  {detail && detail !== service && <small title={detail}>{detail}</small>}
                                </div>
                                <div role="cell"><span className={getStepStatusClass(rowStatus)}>{getStepStatusLabel(rowStatus)}</span></div>
                                <div role="cell">
                                  <button className="button button-small" type="button" disabled={!order.scheduleStep} onClick={() => openStep(order.scheduleStep.id)}>Details</button>
                                </div>
                              </div>
                            )
                          })}
                          {!visibleScheduleOrders.length && (
                            <div className="empty-state staff-schedule-empty" role="row">
                              <div role="cell">
                                <strong>No {scheduleStatusFilter.toLowerCase()} orders</strong>
                                <p>No assigned Job Orders match this schedule filter.</p>
                              </div>
                            </div>
                          )}
                        </div>
                      </>
                    )
                  ) : activePage === 'notifications' ? (
                    workspaceLoading ? (
                      <div className="surface-card staff-state-card" role="status">Loading your notifications…</div>
                    ) : workspaceError ? (
                      <div className="surface-card staff-state-card staff-error" role="alert">
                        <strong>We couldn’t load your notifications.</strong><span>{workspaceError}</span>
                        <button className="button button-primary" type="button" onClick={() => refreshWorkspaceData(true)}>Try again</button>
                      </div>
                    ) : (
                      <section className="surface-card staff-notifications-page notification-center" aria-label="All notifications">
                        <header className="notification-center-toolbar">
                          <div className="notification-center-filters" role="group" aria-label="Filter notifications">
                            <button className={notificationFilter === 'all' ? 'is-selected' : ''} type="button" onClick={() => setNotificationFilter('all')}>All <b>{staffInboxItems.length}</b></button>
                            <button className={notificationFilter === 'unread' ? 'is-selected' : ''} type="button" onClick={() => setNotificationFilter('unread')}>Unread <b>{unreadNotificationCount}</b></button>
                          </div>
                          <button className="button button-secondary" type="button" onClick={markAllNotificationsRead} disabled={!unreadNotificationCount}>Mark all as read</button>
                        </header>
                        {notificationError && <div className="staff-action-message is-error" role="alert">{notificationError}</div>}
                        {visibleInboxItems.length ? (
                          <div className="notification-page-list">
                            {visibleInboxItems.map((item) => (
                              <article className={`notification-page-item notification-page-item--staff ${item.is_read ? 'is-read' : 'is-unread'}`} key={`${item.source}-${item.id}`}>
                                <span className="notification-page-indicator" aria-label={item.is_read ? 'Read' : 'Unread'} title={item.is_read ? 'Read' : 'Unread'} />
                                <div className="notification-page-copy">
                                  <strong>{item.message}</strong>
                                  <div className="notification-page-meta"><span>{item.category}</span><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time></div>
                                  {item.detail && <small>{item.detail}</small>}
                                </div>
                                <div className="notification-page-actions">
                                  {item.source === 'notification' && !item.is_read && (
                                    <button className="button button-small staff-notification-read" type="button" onClick={() => markNotificationRead(item.id)}>Mark as read</button>
                                  )}
                                  {item.order_step_id && item.source === 'notification' && (
                                    <button className="button button-small" type="button" onClick={() => { openStep(item.order_step_id); markNotificationRead(item.id) }}>View</button>
                                  )}
                                </div>
                              </article>
                            ))}
                          </div>
                        ) : (
                          <div className="empty-state staff-notifications-empty notification-center-empty">
                            <span className="empty-icon"><StaffIcon name="notifications" /></span>
                            <strong>{notificationFilter === 'unread' ? 'You’re all caught up' : 'No notifications yet'}</strong>
                            <p>{notificationFilter === 'unread' ? 'There are no unread system notifications.' : 'Announcements and updates about your assigned work will appear here.'}</p>
                          </div>
                        )}
                      </section>
                    )
                  ) : activePage === 'reports' ? (
                    <section className="surface-card staff-report-card">
                      <div className="staff-report-panel-heading">
                        <p className="eyebrow">REPORT FILTERS</p>
                        <span>Choose a due-date range and department for your report.</span>
                      </div>
                      <div className="staff-report-controls">
                        <label className="field">
                          <span className="field-label">Due from</span>
                          <input type="date" value={reportFromDate} onChange={(event) => { setReportFromDate(event.target.value); setReportGenerated(false) }} />
                        </label>
                        <label className="field">
                          <span className="field-label">Due to</span>
                          <input type="date" value={reportToDate} onChange={(event) => { setReportToDate(event.target.value); setReportGenerated(false) }} />
                        </label>
                        <label className="field">
                          <span className="field-label">Department</span>
                          <select value={reportDepartmentFilter} onChange={(event) => { setReportDepartmentFilter(event.target.value); setReportGenerated(false) }}>
                            <option value="all">All handled departments</option>
                            {staffData.departments.map((department) => <option value={department.id} key={department.id}>{department.name}</option>)}
                          </select>
                        </label>
                        <div className="staff-report-control-actions">
                          <button className="button button-primary" type="button" onClick={() => setReportGenerated(true)}>Generate report</button>
                          <button
                            className="button"
                            type="button"
                            onClick={() => {
                              setReportFromDate('')
                              setReportToDate('')
                              setReportDepartmentFilter('all')
                              setReportGenerated(false)
                            }}
                          >
                            Reset
                          </button>
                        </div>
                      </div>
                      {reportGenerated && (
                        <div className="staff-report-output">
                          <header className="staff-report-output-header">
                            <div>
                              <p className="eyebrow">REPORT PREVIEW</p>
                              <h2>Assigned production steps</h2>
                              <p>{reportScopeDescription}</p>
                            </div>
                            <div className="staff-report-export-actions no-print">
                              <button
                                className="button"
                                type="button"
                                onClick={() => downloadStaffReportCsv([
                                  ['Job order', 'Workstation / step', 'Due date', 'Status'],
                                  ...staffReportRows.map(({ order, step }) => [
                                    order.number || '—',
                                    `${step.department?.name || 'Department'} · Step ${step.sequence}`,
                                    formatDueDate(order.dueDate),
                                    step.status,
                                  ]),
                                ])}
                              >
                                Export Excel (CSV)
                              </button>
                              <button className="button button-primary" type="button" onClick={() => window.print()}>Export PDF</button>
                            </div>
                          </header>
                          <div className="staff-report-summary">
                            <div><span>Assigned steps</span><strong>{staffReportRows.length}</strong></div>
                            <small>{reportScopeDescription}</small>
                          </div>
                          {staffReportRows.length ? (
                            <div className="staff-report-table-wrap">
                              <table className="staff-report-table">
                                <thead>
                                  <tr><th>Job order</th><th>Workstation / step</th><th>Due date</th><th>Status</th></tr>
                                </thead>
                                <tbody>
                                  {staffReportRows.map(({ order, step }) => (
                                    <tr key={step.id}>
                                      <td>{order.number || '—'}</td>
                                      <td>{step.department?.name || 'Department'} · Step {step.sequence}</td>
                                      <td>{formatDueDate(order.dueDate)}</td>
                                      <td><span className={getStepStatusClass(step.status)}>{getStepStatusLabel(step.status)}</span></td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ) : (
                            <div className="empty-state staff-report-empty">
                              <strong>No assigned steps found</strong>
                              <p>Try a different due-date range.</p>
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  ) : activePage === 'queue' ? (
                    <>
                      <div className="staff-profile-page">
                        <div className="page-header staff-profile-header">
                          <div>
                            <p className="eyebrow">PRODUCTION WORK</p>
                            <h1 id="staff-page-heading">My Queue</h1>
                            <p className="muted">{pageDetails.queue[1]}</p>
                          </div>
                          <div className="staff-profile-header-actions">
                            <button className="button" type="button" onClick={() => setActivePage('dashboard')}>← Back to dashboard</button>
                          </div>
                        </div>
                        <div className="customer-detail-tabs" role="tablist" aria-label="Your assigned departments">
                          <button id="staff-profile-all-tab" className={staffDetailTab === 'all' ? 'is-active' : ''} type="button" role="tab" aria-selected={staffDetailTab === 'all'} aria-controls="staff-profile-all-panel" onClick={() => { setStaffDetailTab('all'); setDepartmentFilter('all') }}>All Departments<b>{new Set([...queue.map((step) => step.id), ...staffOrderRows.map(({ step }) => step.id)]).size}</b></button>
                          {staffData.departments.map((department) => {
                            const count = new Set([
                              ...queue.filter((step) => step.department_id === department.id).map((step) => step.id),
                              ...staffOrderRows.filter(({ step }) => step.department_id === department.id).map(({ step }) => step.id),
                            ]).size
                            return (
                              <button id={`staff-profile-${department.id}-tab`} className={staffDetailTab === department.id ? 'is-active' : ''} type="button" role="tab" aria-selected={staffDetailTab === department.id} aria-controls={`staff-profile-${department.id}-panel`} key={department.id} onClick={() => { setStaffDetailTab(department.id); setDepartmentFilter(department.id) }}>
                                {department.name}<b>{count}</b>
                              </button>
                            )
                          })}
                        </div>
                        <section className="surface-card customer-orders-panel" id="staff-profile-all-panel" role="tabpanel" aria-labelledby="staff-profile-all-tab" hidden={staffDetailTab !== 'all'}>
                          <header className="customer-section-heading customer-orders-heading"><div><p className="eyebrow">DEPARTMENTS</p><h2>All Departments</h2></div><span>{new Set([...queue.map((step) => step.id), ...staffOrderRows.map(({ step }) => step.id)]).size} processes</span></header>
                          <StaffProfileQueueList rows={queueStatusFilter === 'completed' ? completedQueueRows : visibleQueueRows} filterScope="all department" activeCount={queue.length} doneCount={completedQueueRows.length} queueLoading={queueLoading} queueError={queueError} onRetry={() => refreshQueue(true)} search={queueSearch} onSearch={setQueueSearch} statusFilter={queueStatusFilter} onStatusFilter={setQueueStatusFilter} onAccept={handleAcceptQueueStep} onOpen={openStep} acceptingStepId={acceptingStepId} staffActive={staffData.profile.is_active} onClear={() => { setQueueSearch(''); setQueueStatusFilter('active') }} />
                        </section>
                        {staffData.departments.map((department) => {
                          const departmentRows = staffOrderRows.filter(({ step }) => step.department_id === department.id)
                          const doneRows = completedQueueRows.filter((step) => step.department_id === department.id)
                          const departmentQueueRows = queue.filter((step) => step.department_id === department.id)
                          const departmentCount = new Set([
                            ...departmentQueueRows.map((step) => step.id),
                            ...departmentRows.map(({ step }) => step.id),
                            ...doneRows.map((step) => step.id),
                          ]).size
                          return (
                            <section className="surface-card customer-orders-panel" id={`staff-profile-${department.id}-panel`} role="tabpanel" aria-labelledby={`staff-profile-${department.id}-tab`} hidden={staffDetailTab !== department.id} key={department.id}>
                              <header className="customer-section-heading customer-orders-heading"><div><p className="eyebrow">DEPARTMENT</p><h2>{department.name}</h2></div><span>{departmentCount} {departmentCount === 1 ? 'process' : 'processes'}</span></header>
                              <StaffProfileQueueList rows={queueStatusFilter === 'completed' ? doneRows : visibleQueueRows.filter((step) => step.department_id === department.id)} filterScope={department.name} activeCount={departmentQueueRows.length} doneCount={doneRows.length} queueLoading={queueLoading} queueError={queueError} onRetry={() => refreshQueue(true)} search={queueSearch} onSearch={setQueueSearch} statusFilter={queueStatusFilter} onStatusFilter={setQueueStatusFilter} onAccept={handleAcceptQueueStep} onOpen={openStep} acceptingStepId={acceptingStepId} staffActive={staffData.profile.is_active} onClear={() => { setQueueSearch(''); setQueueStatusFilter('active') }} />
                            </section>
                          )
                        })}
                      </div>
                      {!staffData.profile.is_active && (
                        <div className="surface-card staff-state-card staff-error" role="alert">
                          <strong>Your staff account is inactive.</strong>
                          <span>Ask your Admin or Secretary to reactivate your account before working on production steps.</span>
                        </div>
                      )}
                    </>
                  ) : null}
                </>
              )}
            </section>
          </div>
        </div>
      </main>
      {selectedStepId && (
        <div className="modal-backdrop staff-step-backdrop" role="presentation">
          <section className="order-modal staff-step-modal" role="dialog" aria-modal="true" aria-labelledby="staff-step-title">
            <header className="modal-header">
              <div>
                <p className="eyebrow">PRODUCTION STEP</p>
                <h2 id="staff-step-title">{stepDetails?.order?.number || 'Job Order details'}</h2>
              </div>
              <button className="close-button" type="button" aria-label="Close step details" onClick={closeStep}>×</button>
            </header>
            {detailsLoading || !stepDetails ? (
              <div className="staff-step-modal-body">
                {actionError ? <div className="staff-action-message is-error" role="alert">{actionError}</div> : <div className="staff-state-card" role="status">Loading order and step details…</div>}
              </div>
            ) : (
              <>
                <div className="order-form staff-step-modal-body">
                  <section className="form-section">
                    <div className="staff-step-summary">
                      <span className={getStepStatusClass(stepDetails.step.status)}>{getStepStatusLabel(stepDetails.step.status)}</span>
                      <strong>{stepDetails.step.department?.name || 'Department'}</strong>
                      <span>{stepDetails.order.customerName || 'Customer not specified'} · {stepDetails.order.service || 'Product not specified'}</span>
                    </div>
                    {isStepOverdue({ ...stepDetails.step, order: stepDetails.order }) && (
                      <p className="staff-queue-rejection">This Job Order is overdue. Due {formatDueDate(stepDetails.order.dueDate)}.</p>
                    )}
                    {stepDetails.step.reject_reason && stepDetails.step.status === 'Needs Redo' && (
                      <div className="staff-redo-reason"><strong>Needs redo</strong><p>{stepDetails.step.reject_reason}</p></div>
                    )}
                    {stepDetails.step.paused_at != null && (
                      <div className="staff-redo-reason">
                        <strong>Work paused</strong>
                        <p>{stepDetails.step.pause_reason || 'Waiting on an operational dependency.'}</p>
                      </div>
                    )}
                  </section>
                  <section className="form-section staff-job-order-overview">
                    <h3>Job Order overview</h3>
                    <section className="staff-update-workflow" aria-label="Step update workflow">
                      <div className={`staff-update-stage ${selectedStepStarted ? 'is-complete' : ['Pending', 'Needs Redo'].includes(selectedStepStatus) ? 'is-active' : ''}`}><b>1</b><span><strong>Review job</strong><small>Check the specifications and notes.</small></span></div>
                      <div className={`staff-update-stage ${selectedStepCompleted || submittingSelectedStep ? 'is-complete' : selectedStepStatus === 'In Progress' ? 'is-active' : ''}`}><b>2</b><span><strong>Add proof photos</strong><small>Attach at least one image showing the completed work.</small></span></div>
                      <div className={`staff-update-stage ${selectedStepCompleted ? 'is-complete' : submittingSelectedStep ? 'is-active' : ''}`}><b>3</b><span><strong>Complete step</strong><small>{selectedStepCompleted ? 'Served. The next department can start.' : 'Completing this step releases the next department.'}</small></span></div>
                    </section>
                    <dl>
                      <div><dt>Current department</dt><dd>{stepDetails.order.currentDepartment || stepDetails.step.department?.name || 'Not assigned'}</dd></div>
                      {stepDetails.order.assignedDepartments.length > 0 && <div><dt>Production route</dt><dd>{stepDetails.order.assignedDepartments.join(' · ')}</dd></div>}
                    </dl>
                  </section>
                  <section className="form-section staff-material-pov">
                    <h3>Materials</h3>
                    {stepDetails.bomMaterials && stepDetails.bomMaterials.length > 0 ? (
                      <div className="staff-order-items-table-wrap">
                        <table className="staff-order-items-table">
                          <thead>
                            <tr>
                              <th scope="col">Department</th>
                              <th scope="col">Material</th>
                              <th scope="col">Description</th>
                              <th scope="col">Qty / Unit</th>
                              <th scope="col">Wastage %</th>
                              <th scope="col">Total Needed</th>
                            </tr>
                          </thead>
                          <tbody>
                            {stepDetails.bomMaterials.map((mat, index) => (
                              <tr key={index}>
                                <td>{mat.section ? mat.section.charAt(0).toUpperCase() + mat.section.slice(1) : '—'}</td>
                                <td><strong>{mat.materialName || '—'}</strong></td>
                                <td>{mat.specification || '—'}</td>
                                <td>{mat.qtyPerUnit ?? '—'}</td>
                                <td>{mat.wastagePct != null ? `${mat.wastagePct}%` : '0%'}</td>
                                <td><strong>{mat.totalNeeded != null ? `${mat.totalNeeded} ${mat.unit || ''}`.trim() : '—'}</strong></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : stepDetails.items.length > 0 ? (
                      <div className="staff-order-items-table-wrap">
                        <table className="staff-order-items-table">
                          <thead><tr><th scope="col">Section</th><th scope="col">Material</th><th scope="col">Description</th><th scope="col">Qty / Unit</th><th scope="col">Wastage %</th><th scope="col">Total Needed</th></tr></thead>
                          <tbody>{stepDetails.items.map((item, index) => (
                            <tr key={`${item.item_index ?? index}-${item.item}`}>
                              <td>{item.section || '—'}</td>
                              <td><strong>{item.item || 'Item'}</strong></td>
                              <td>{item.unit || '—'}</td>
                              <td>{item.quantity || '—'}</td>
                              <td>{item.wastagePct != null ? `${item.wastagePct}%` : '0%'}</td>
                              <td><strong>{item.totalNeeded != null ? `${item.totalNeeded} ${item.unit || ''}`.trim() : `${item.quantity || '—'} ${item.unit || ''}`.trim()}</strong></td>
                            </tr>
                          ))}</tbody>
                        </table>
                      </div>
                    ) : (
                      <p style={{ color: 'var(--muted)', fontSize: '.8rem', margin: 0 }}>No materials listed for this Job Order.</p>
                    )}
                    {stepDetails.order.materialPov?.description && <p>{stepDetails.order.materialPov.description}</p>}
                  </section>
                  <section className="form-section staff-secretary-brief">
                    <h3>Secretary’s description & notes</h3>
                    <div><span>Description</span><p>{stepDetails.order.description || 'No additional job description was provided.'}</p></div>
                    <div><span>Secretary’s notes</span><p>{stepDetails.order.notes ? (Array.isArray(stepDetails.order.notes) ? stepDetails.order.notes.map((note) => note.text).filter(Boolean).join(' · ') : stepDetails.order.notes) : 'No notes from the Secretary.'}</p></div>
                  </section>
                  {stepDetails.proofs.length > 0 && (
                    <section className="form-section">
                      <h3>Previous proof photos</h3>
                      <div className="staff-proof-gallery">
                        {stepDetails.proofs.map((proof) => (
                          <a href={proof.signedUrl} target="_blank" rel="noreferrer" key={proof.id}>
                            <img src={proof.signedUrl} alt={`Proof uploaded ${formatDueDate(proof.uploaded_at.slice(0, 10))}`} />
                            <span>{formatDueDate(proof.uploaded_at.slice(0, 10))}</span>
                          </a>
                        ))}
                      </div>
                    </section>
                  )}
                  {stepDetails.step.status === 'In Progress' && stepDetails.step.paused_at == null && (
                    <section className="form-section">
                      <h3>2. Add proof photos</h3>
                      <label className="field file-field">
                        <span className="field-label">Proof photos <span className="required">*</span></span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          multiple
                          onChange={(event) => setSelectedFiles(Array.from(event.target.files || []))}
                        />
                        <small>JPG, PNG, or WebP; up to 10 MB per photo. You can use your camera or photo gallery.</small>
                      </label>
                      {selectedFilePreviews.length > 0 && (
                        <div className="staff-proof-preview">
                          {selectedFilePreviews.map(({ file, url }) => (
                            <div key={`${file.name}-${file.lastModified}`}>
                              <img src={url} alt={`Selected proof ${file.name}`} />
                              <span>{file.name}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      <p className="staff-update-help">Upload at least one image as proof to complete this step and release the next department.</p>
                    </section>
                  )}
                  {stepDetails.step.status === 'In Progress' && stepDetails.step.paused_at != null && (
                    <section className="form-section">
                      <h3>Resume active work</h3>
                      <p className="staff-update-help">Waiting time is excluded from active processing duration until you resume.</p>
                      <button className="button button-primary" type="button" onClick={handleResumeStep} disabled={actionPending || !staffData.profile.is_active}>
                        {actionPending ? 'Resuming…' : 'Resume work'}
                      </button>
                    </section>
                  )}
                  {actionError && <div className="staff-action-message is-error" role="alert">{actionError}</div>}
                  {actionMessage && <div className="staff-action-message" role="status">{actionMessage}</div>}
                </div>
                <footer className="modal-actions staff-step-actions">
                  <span className="staff-step-action-hint">
                    {stepDetails.step.status === 'In Progress'
                      ? stepDetails.step.paused_at
                        ? 'Work is paused; resume before uploading proof or submitting.'
                        : (selectedFiles.length > 0 || stepDetails.proofs.some((proof) => new Date(proof.uploaded_at) >= new Date(stepDetails.step.started_at)))
                          ? 'Ready to complete this step and release the next department.'
                          : 'Attach at least one proof photo before submitting.'
                      : 'Each step is checked against your department assignment.'}
                  </span>
                  <span className="modal-spacer" />
                  {['Pending', 'Needs Redo'].includes(stepDetails.step.status) && (
                    <button className="button button-primary" type="button" onClick={() => setConfirmStartWorkStepId(stepDetails.step.id)} disabled={actionPending || !staffData.profile.is_active}>
                      {actionPending ? 'Starting…' : stepDetails.step.status === 'Needs Redo' ? 'Start redo work' : 'Start work'}
                    </button>
                  )}
                  {stepDetails.step.status === 'In Progress' && stepDetails.step.paused_at == null && (
                    <button
                      className="button button-primary"
                      type="button"
                      onClick={handleCompleteStep}
                      disabled={actionPending || !(selectedFiles.length > 0 || stepDetails.proofs.some((proof) => new Date(proof.uploaded_at) >= new Date(stepDetails.step.started_at)))}
                    >
                      {actionPending ? 'Completing…' : 'Complete step'}
                    </button>
                  )}
                </footer>
              </>
            )}
          </section>
        </div>
      )}
      <AppAlert message={staffAlert?.[0]} tone={staffAlert?.[2]} onClose={() => staffAlert?.[1]('')} />

      {/* ── Start Work review reminder modal ─────────────────── */}
      {confirmStartWorkStepId && (
        <div className="app-alert-backdrop" role="presentation">
          <section className="app-alert app-alert-success" role="alertdialog" aria-modal="true" aria-labelledby="start-work-alert-title">
            <div className="app-alert-copy">
              <h2 id="start-work-alert-title">Before you start</h2>
              <p>Before you start your work, review your materials.</p>
            </div>
            <button className="app-alert-close" type="button" aria-label="Cancel" onClick={() => setConfirmStartWorkStepId('')}>×</button>
            <div className="app-alert-actions">
              <button className="button" type="button" onClick={() => setConfirmStartWorkStepId('')}>Cancel</button>
              <button
                className="button button-primary"
                type="button"
                disabled={actionPending}
                autoFocus
                onClick={() => {
                  setConfirmStartWorkStepId('')
                  handleStartStep()
                }}
              >
                {actionPending ? 'Starting…' : 'Okay, start work'}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}

export default StaffApp
