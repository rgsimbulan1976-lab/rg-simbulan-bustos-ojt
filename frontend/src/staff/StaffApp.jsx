import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import logo from '../viber_image_2026-12-01_13-03-53-342.png'
import { supabase } from '../lib/supabase'
import {
  acceptStaffStep,
  completeStaffStep,
  fetchMyStaffData,
  fetchStaffQueue,
  fetchStaffStepDetails,
  fetchStaffWorkspaceData,
  pauseStaffStep,
  startStaffStep,
  resumeStaffStep,
  subscribeToMyStaffData,
  subscribeToStaffQueue,
  uploadStaffProofs,
} from '../lib/staffStore'
import { getAppAccountStatus, getUserAppRole } from '../lib/appRole'
import BrandLoading from '../shared/BrandLoading'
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
  const due = new Date(`${step.order.dueDate}T23:59:59`)
  return !Number.isNaN(due.getTime()) && due < new Date()
}

function getStepStatusClass(status) {
  return `staff-step-status staff-step-status-${status.toLowerCase().replace(/\s+/g, '-')}`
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
    queue: <><path d="M5 5h14M5 10h14M5 15h9" /><circle cx="18" cy="16" r="3" /><path d="M18 14.5V16l1.2.8" /></>,
    departments: <><path d="M4 20V5h7v15M11 9h9v11M7 8h1M7 12h1M14 12h1M17 12h1M14 16h1M17 16h1" /></>,
    active: <><circle cx="12" cy="12" r="8" /><path d="M12 7v5l3 2" /></>,
    completed: <path d="m5 12 4.2 4.2L19 6.5" />,
    due: <><path d="M12 3.5 21 20.5H3z" /><path d="M12 9v4M12 16h.01" /></>,
    search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 4 4" /></>,
    activity: <><circle cx="12" cy="12" r="8" /><path d="M12 7v5h4" /></>,
reports: <><path d="M4 20V4M4 20h17M8 16v-4h3v4M14 16V8h3v8M20 16V5" /></>,
    redo: <><path d="M19 8V4l-3 3a7 7 0 1 0 2 8" /><path d="M19 4v4h-4" /></>,
    account: <><path d="M12 3.5 19 6v5.5c0 4.2-2.9 7.4-7 9-4.1-1.6-7-4.8-7-9V6z" /><path d="m8.7 12 2.1 2.1 4.5-4.5" /></>,
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true">{icons[name] || icons.dashboard}</svg>
}

const STAFF_NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { id: 'orders', label: 'Job Orders', icon: 'orders' },
  { id: 'schedule', label: 'Schedule', icon: 'schedule' },
  { id: 'queue', label: 'My Queue', icon: 'queue' },
  { id: 'departments', label: 'My Departments', icon: 'departments' },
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
  const [workspaceData, setWorkspaceData] = useState({ orders: [], activities: [] })
  const [workspaceLoading, setWorkspaceLoading] = useState(true)
  const [workspaceError, setWorkspaceError] = useState('')
  const [departmentFilter, setDepartmentFilter] = useState('all')
  const [queueSearch, setQueueSearch] = useState('')
  const [queueStatusFilter, setQueueStatusFilter] = useState('active')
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
  const [proofNote, setProofNote] = useState('')
  const [pauseReason, setPauseReason] = useState('Waiting for materials')
  const [selectedFiles, setSelectedFiles] = useState([])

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

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light'
    localStorage.setItem('rgSimbulanTheme', darkMode ? 'dark' : 'light')
  }, [darkMode])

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

  const queueCounts = useMemo(() => ({
    pending: departmentQueue.filter((step) => step.status === 'Pending').length,
    inProgress: departmentQueue.filter((step) => step.status === 'In Progress' && !step.paused_at).length,
    paused: departmentQueue.filter((step) => step.status === 'In Progress' && step.paused_at).length,
    needsRedo: departmentQueue.filter((step) => step.status === 'Needs Redo').length,
  }), [departmentQueue])

  const staffOrderRows = useMemo(() => (
    workspaceData.orders.flatMap((order) => order.steps
      .filter((step) => step.assigned_staff_id === staffData?.user?.id)
      .map((step) => ({ order, step })))
  ), [staffData?.user?.id, workspaceData.orders])

  const completedQueue = useMemo(() => {
    const search = queueSearch.trim().toLowerCase()
    return staffOrderRows.filter(({ order, step }) => (
      step.status === 'Completed'
      && (departmentFilter === 'all' || step.department_id === departmentFilter)
      && (!search || [
        order.number,
        order.customerName,
        order.service,
        step.department?.name,
        step.sequence,
      ].some((value) => String(value ?? '').toLowerCase().includes(search)))
    )).map(({ order, step }) => ({ ...step, order }))
  }, [departmentFilter, queueSearch, staffOrderRows])

  const visibleQueueRows = queueStatusFilter === 'completed' ? completedQueue : visibleQueue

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
      return matchesSearch
        && matchesStatus
        && matchesDepartment
        && (!orderFromDate || order.dueDate >= orderFromDate)
        && (!orderToDate || order.dueDate <= orderToDate)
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

  const dashboardCounts = useMemo(() => {
    const todayKey = getLocalDateKey()
    const allSteps = workspaceData.orders.flatMap((order) => order.steps.map((step) => ({ ...step, order })))
    const completedToday = allSteps.filter((step) => step.status === 'Completed' && step.completed_at && getLocalDateKey(step.completed_at) === todayKey).length
    const overdue = workspaceData.orders.filter((order) => order.dueDate && order.dueDate < todayKey && !['Completed', 'Cancelled'].includes(order.status)).length
    const dueToday = workspaceData.orders.filter((order) => order.dueDate === todayKey && !['Completed', 'Cancelled'].includes(order.status)).length
    return {
      assignedOrders: workspaceData.orders.length,
      completedToday,
      dueToday,
      overdue,
      activeSteps: allSteps.filter((step) => ['Pending', 'In Progress', 'Needs Redo'].includes(step.status)).length,
    }
  }, [workspaceData.orders])

  const upcomingOrders = useMemo(() => (
    workspaceData.orders
      .filter((order) => order.dueDate && !['Completed', 'Cancelled'].includes(order.status))
      .sort((left, right) => left.dueDate.localeCompare(right.dueDate))
      .slice(0, 5)
  ), [workspaceData.orders])

  const scheduleOrders = useMemo(() => (
    workspaceData.orders.map((order) => {
      const step = order.steps.find((entry) => entry.status === 'Needs Redo')
        || order.steps.find((entry) => entry.status === 'In Progress')
        || order.steps.find((entry) => entry.status === 'Pending')
        || order.steps.find((entry) => entry.status === 'Locked')
        || order.steps[order.steps.length - 1]
      const scheduleStatus = order.steps.every((entry) => entry.status === 'Completed')
        ? 'Done'
        : order.steps.some((entry) => ['In Progress', 'Needs Redo'].includes(entry.status))
          ? 'Active'
          : 'Pending'
      const departments = [...new Set(order.steps.map((entry) => entry.department?.name).filter(Boolean))]
      return { ...order, scheduleStatus, scheduleStep: step, departments }
    }).sort((left, right) => (
      String(left.dueDate || '9999-12-31').localeCompare(String(right.dueDate || '9999-12-31'))
    ))
  ), [workspaceData.orders])

  const scheduleStatusTotals = ['All', 'Active', 'Pending', 'Done'].map((status) => [
    status,
    status === 'All' ? scheduleOrders.length : scheduleOrders.filter((order) => order.scheduleStatus === status).length,
  ])
  const visibleScheduleOrders = scheduleStatusFilter === 'All'
    ? scheduleOrders
    : scheduleOrders.filter((order) => order.scheduleStatus === scheduleStatusFilter)

  const pageDetails = {
    dashboard: ['Dashboard', 'A quick view of your assigned Job Orders and work due soon.'],
    orders: ['Job orders', 'Search, filter, and track orders assigned to your departments.'],
    schedule: ['Schedule & deadlines', 'Upcoming assigned work and due dates at a glance.'],
    queue: ['My Queue', 'Work assigned to your departments, prioritized by urgency and due date.'],
    departments: ['My Departments', 'Your assigned production areas are managed by your Admin or Secretary.'],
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
    setProofNote('')
    setPauseReason('Waiting for materials')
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
    setProofNote('')
    setPauseReason('Waiting for materials')
  }

  async function handleStartStep() {
    if (!stepDetails) return
    setActionPending(true)
    setActionError('')
    setActionMessage('')
    try {
      await startStaffStep(stepDetails.step.id)
      await Promise.all([refreshQueue(), refreshStepDetails(stepDetails.step.id)])
      setActionMessage('Work started. Add your proof photos and progress update, then submit the step.')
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
          note: proofNote,
        })
        setSelectedFiles([])
      }
      await completeStaffStep(stepDetails.step.id, proofNote)
      await Promise.all([refreshQueue(), refreshStepDetails(stepDetails.step.id)])
      setActionMessage('Work submitted for quality review. The next department can start after approval.')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to complete this production step.')
    } finally {
      setActionPending(false)
    }
  }

  async function handlePauseStep() {
    if (!stepDetails) return
    setActionPending(true)
    setActionError('')
    setActionMessage('')
    try {
      await pauseStaffStep(stepDetails.step.id, pauseReason)
      await Promise.all([refreshQueue(), refreshStepDetails(stepDetails.step.id)])
      setActionMessage('Work paused. This recorded wait will be excluded from active processing time.')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to pause this production step.')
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
              onClick={() => { setActivePage(item.id); setMobileNavOpen(false) }}
            >
              <span className="icon"><StaffIcon name={item.icon} /></span>
              <span>{item.label}</span>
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
                <button className="top-icon-button notification-button" type="button" aria-label={`${visibleStaffNotificationItems.length} notifications`} aria-expanded={notificationOpen} onClick={() => setNotificationOpen((open) => !open)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
                  {visibleStaffNotificationItems.length > 0 && <i>{Math.min(visibleStaffNotificationItems.length, 9)}</i>}
                </button>
                {notificationOpen && (
                  <div className="popover notification-popover">
                    <strong>Notifications</strong>
                    <small>{workspaceError || (workspaceLoading ? 'Loading assigned order alerts...' : `${visibleStaffNotificationItems.length} assigned order alerts need attention`)}</small>
                    {visibleStaffNotificationItems.slice(0, 5).map(({ order, alert, detail, key }) => (
                      <div className="notification-entry" key={key}>
                        <button className="notification-item-open" type="button" onClick={() => { setActivePage(alert === 'Needs redo' ? 'queue' : 'orders'); setNotificationOpen(false) }}>
                          <span className="notification-dot" /><span className="notification-item-copy">{alert}<small>{detail}</small></span>
                        </button>
                        <button className="notification-dismiss" type="button" aria-label={`Dismiss ${alert.toLowerCase()} alert for ${order.number || 'job order'}`} onClick={() => setDismissedNotificationKeys((current) => new Set(current).add(key))}>×</button>
                      </div>
                    ))}
                    {!workspaceLoading && !workspaceError && !visibleStaffNotificationItems.length && <p>You're all caught up.</p>}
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
                  {activePage !== 'dashboard' && (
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
                            <article className="metric-card">
                              <span className="metric-icon"><StaffIcon name="orders" /></span>
                              <span className="metric-copy"><span>Assigned orders</span><strong>{dashboardCounts.assignedOrders}</strong><small>Visible to your departments</small></span>
                            </article>
                            <article className="metric-card">
                              <span className="metric-icon metric-blue"><StaffIcon name="active" /></span>
                              <span className="metric-copy"><span>Active steps</span><strong>{dashboardCounts.activeSteps}</strong><small>Pending, active, or redo</small></span>
                            </article>
                            <article className="metric-card">
                              <span className="metric-icon"><StaffIcon name="completed" /></span>
                              <span className="metric-copy"><span>Steps completed today</span><strong>{dashboardCounts.completedToday}</strong><small>Your assigned departments</small></span>
                            </article>
                            <article className="metric-card">
                              <span className="metric-icon metric-amber"><StaffIcon name="due" /></span>
                              <span className="metric-copy"><span>Due today / overdue</span><strong>{dashboardCounts.dueToday} / {dashboardCounts.overdue}</strong><small>Open Job Orders</small></span>
                            </article>
                          </div>
                        </section>

                        {workspaceError && <div className="surface-card staff-live-warning" role="alert">Some dashboard information could not be refreshed: {workspaceError}</div>}

                        <div className="primary-workspace-grid staff-dashboard-workspace">
                          <section className="dashboard-section pipeline-workspace" aria-labelledby="staff-priority-heading">
                            <div className="section-heading">
                              <div><p className="eyebrow">MY WORK</p><h2 id="staff-priority-heading">My priority queue</h2></div>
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
                            {upcomingOrders.length ? (
                              <div className="deadline-list">
                                {upcomingOrders.map((order) => {
                                  const step = order.steps.find((entry) => entry.status === 'Needs Redo')
                                    || order.steps.find((entry) => entry.status === 'In Progress')
                                    || order.steps.find((entry) => ['Pending', 'Locked'].includes(entry.status))
                                    || order.steps[order.steps.length - 1]
                                  const due = new Date(`${order.dueDate}T00:00:00`)
                                  return (
                                    <button className="deadline-item staff-deadline-item" type="button" key={order.id} onClick={() => openStep(step.id)}>
                                      <span className="deadline-date"><b>{due.getDate()}</b><small>{new Intl.DateTimeFormat('en', { month: 'short' }).format(due)}</small></span>
                                      <span className="deadline-copy"><strong>{order.service || 'Job Order'}</strong><small>{order.number} · {order.customerName || 'Customer'} · {step.department?.name || 'Department'}</small></span>
                                      <span className={getStepStatusClass(step.status)}>{step.status}</span>
                                    </button>
                                  )
                                })}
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
                          {workspaceData.activities.length ? (
                            <div className="activity-feed">
                              {workspaceData.activities.slice(0, 6).map((activity) => {
                                const activityAction = activity.action.replaceAll('_', ' ')
                                const departmentName = activity.details?.department || 'Production'
                                const orderNumber = activity.details?.order_number || activity.order?.number || 'Job Order'
                                return (
                                  <div className="activity-item" key={activity.id}>
                                    <span className="activity-marker" aria-hidden="true" />
                                    <p>{departmentName}: {activityAction} · {orderNumber}<small>{formatDueDate(activity.created_at.slice(0, 10))}</small></p>
                                  </div>
                                )
                              })}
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
                                    {['Locked', 'Pending', 'In Progress', 'Needs Redo', 'Completed'].map((status) => <option value={status} key={status}>{status}</option>)}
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
                                <th scope="col">Created</th>
                                <th scope="col">Due date</th>
                                <th scope="col">Current department</th>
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
                                    <td data-label="Created">{formatCreatedDate(order.createdOn)}</td>
                                    <td
                                      data-label="Due date"
                                      className={step.status === 'Completed' ? 'staff-order-due-completed' : overdue ? 'text-danger' : ''}
                                    >
                                      {formatDueDate(order.dueDate)}
                                    </td>
                                    <td data-label="Current department">{step.department?.name || 'Department'}</td>
                                    <td data-label="Status"><span className={getStepStatusClass(step.status)}>{step.status}</span></td>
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
                        <div className="surface-card schedule-page-list staff-schedule-page-list">
                          <div className="staff-schedule-columns" aria-hidden="true">
                            <span>Due date</span>
                            <span>Order details</span>
                            <span>Status</span>
                            <span>Action</span>
                          </div>
                          {visibleScheduleOrders.map((order) => {
                            const due = order.dueDate ? new Date(`${order.dueDate}T00:00:00`) : null
                            const rowStatus = order.scheduleStatus === 'Done' ? 'Done' : order.scheduleStep.status
                            const statusColor = rowStatus === 'Done' || rowStatus === 'Completed'
                              ? 'status-green'
                              : rowStatus === 'In Progress'
                                ? 'status-blue'
                                : rowStatus === 'Locked'
                                  ? 'status-gray'
                                  : rowStatus === 'Needs Redo'
                                    ? 'status-red'
                                    : ''
                            return (
                              <div className="schedule-row staff-schedule-row" key={order.id}>
                                <div className="schedule-day">
                                  <b>{due && !Number.isNaN(due.getTime()) ? due.getDate() : '—'}</b>
                                  <small>{due && !Number.isNaN(due.getTime()) ? new Intl.DateTimeFormat('en', { month: 'short' }).format(due) : 'TBD'}</small>
                                </div>
                                <div className="schedule-info staff-schedule-info">
                                  <strong>{order.service || 'Job Order'}</strong>
                                  <small>{order.number} · {order.customerName || 'Customer'} · {order.dueTime || '16:00'} · {order.departments.join(', ') || 'Assigned department'}</small>
                                </div>
                                <span className={`status-badge ${statusColor}`}><i aria-hidden="true" />{rowStatus}</span>
                                <button className="button button-small" type="button" onClick={() => openStep(order.scheduleStep.id)}>Details</button>
                              </div>
                            )
                          })}
                          {!visibleScheduleOrders.length && (
                            <div className="empty-state">
                              <span className="empty-icon"><StaffIcon name="search" /></span>
                              <strong>No {scheduleStatusFilter.toLowerCase()} orders</strong>
                              <p>No assigned Job Orders match this schedule filter.</p>
                            </div>
                          )}
                        </div>
                      </>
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
                                      <td><span className={getStepStatusClass(step.status)}>{step.status}</span></td>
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
                      {!staffData.profile.is_active && (
                        <div className="surface-card staff-state-card staff-error" role="alert">
                          <strong>Your staff account is inactive.</strong>
                          <span>Ask your Admin or Secretary to reactivate your account before working on production steps.</span>
                        </div>
                      )}
                      <div className="metric-grid staff-summary-grid staff-queue-summary-grid">
                        <article className="metric-card">
                          <span className="metric-icon"><StaffIcon name="active" /></span>
                          <span className="metric-copy"><span>Pending</span><strong>{queueCounts.pending}</strong><small>Waiting to start</small></span>
                        </article>
                        <article className="metric-card">
                          <span className="metric-icon"><StaffIcon name="redo" /></span>
                          <span className="metric-copy"><span>In Progress</span><strong>{queueCounts.inProgress}</strong><small>Active work</small></span>
                        </article>
                        <article className="metric-card">
                          <span className="metric-icon metric-amber"><StaffIcon name="due" /></span>
                          <span className="metric-copy"><span>Paused</span><strong>{queueCounts.paused}</strong><small>Waiting on a dependency</small></span>
                        </article>
                        <article className="metric-card">
                          <span className="metric-icon metric-amber"><StaffIcon name="due" /></span>
                          <span className="metric-copy"><span>Needs Redo</span><strong>{queueCounts.needsRedo}</strong><small>Secretary feedback</small></span>
                        </article>
                      </div>

                      <section className="dashboard-section" aria-labelledby="staff-queue-heading">
                        <div className="section-heading staff-queue-heading">
                          <div>
                            <p className="eyebrow">PRODUCTION WORK</p>
                            <h2 id="staff-queue-heading">Assigned steps</h2>
                          </div>
                          <span className="count-chip">{visibleQueue.length} active · {completedQueue.length} done</span>
                        </div>
                        <div className="staff-queue-toolbar">
                          <div className="staff-department-tabs" role="group" aria-label="Filter queue by department">
                            <button
                              className={departmentFilter === 'all' ? 'is-selected' : ''}
                              type="button"
                              onClick={() => setDepartmentFilter('all')}
                            >
                              All departments
                            </button>
                            {staffData.departments.map((department) => (
                              <button
                                className={departmentFilter === department.id ? 'is-selected' : ''}
                                type="button"
                                key={department.id}
                                onClick={() => setDepartmentFilter(department.id)}
                              >
                                {department.name}
                              </button>
                            ))}
                          </div>
                          <label className="search-field staff-queue-search">
                            <span className="staff-search-icon"><StaffIcon name="search" /></span>
                            <input
                              aria-label="Search My Queue"
                              type="search"
                              value={queueSearch}
                              onChange={(event) => setQueueSearch(event.target.value)}
                              placeholder="Search job order, customer or product"
                            />
                          </label>
                          <label className="staff-queue-sort">
                            <span>Show</span>
                            <select aria-label="Filter My Queue by status" value={queueStatusFilter} onChange={(event) => setQueueStatusFilter(event.target.value)}>
                              <option value="active">Active Job Orders</option>
                              <option value="completed">Completed Job Orders</option>
                            </select>
                          </label>
                        </div>

                        {queueActionError && <div className="staff-action-message is-error" role="alert">{queueActionError}</div>}
                        {queueActionMessage && <div className="staff-action-message" role="status">{queueActionMessage}</div>}

                        {queueLoading ? (
                          <div className="staff-queue-list" aria-label="Loading queue" aria-busy="true">
                            {[1, 2, 3].map((item) => <div className="surface-card staff-queue-skeleton" key={item} />)}
                          </div>
                        ) : queueError ? (
                          <div className="surface-card staff-state-card staff-error" role="alert">
                            <strong>We couldn’t load your queue.</strong>
                            <span>{queueError}</span>
                            <button className="button button-primary" type="button" onClick={() => refreshQueue(true)}>Try again</button>
                          </div>
                        ) : visibleQueueRows.length ? (
                          <div className="table-scroll staff-queue-table-scroll">
                            <table className="data-table staff-queue-table" aria-label="Assigned steps in your queue">
                              <thead>
                                <tr>
                                  <th scope="col">Job Order</th>
                                  <th scope="col">Workstation / Step</th>
                                  <th scope="col">Customer</th>
                                  <th scope="col">Product / service</th>
                                  <th scope="col">Due date</th>
                                  <th scope="col">Priority</th>
                                  <th scope="col">Status</th>
                                  <th scope="col">Action</th>
                                </tr>
                              </thead>
                              <tbody>
                                {visibleQueueRows.map((step) => {
                                  const overdue = isStepOverdue(step)
                                  const priority = step.order.priority || 'Normal'
                                  return (
                                    <tr key={step.id}>
                                      <td data-label="Job Order">
                                        <div className="staff-queue-job">
                                          <strong>{step.order.number || 'Job Order'}</strong>
                                          {step.status === 'Needs Redo' && step.reject_reason && (
                                            <p className="staff-queue-rejection"><strong>Secretary feedback:</strong> {step.reject_reason}</p>
                                          )}
                                        </div>
                                      </td>
                                      <td data-label="Workstation / Step">
                                        <span className="staff-queue-step-chip">{step.department?.name || 'Production step'} · Step {step.sequence}</span>
                                      </td>
                                      <td data-label="Customer">{step.order.customerName || 'Not specified'}</td>
                                      <td className="staff-queue-product" data-label="Product / service" title={step.order.service || 'Not specified'}>
                                        <span>{step.order.service || 'Not specified'}</span>
                                      </td>
                                      <td className={overdue ? 'text-danger' : ''} data-label="Due date" title={formatDueDate(step.order.dueDate)}>
                                        {formatDueDate(step.order.dueDate)}
                                      </td>
                                      <td data-label="Priority">
                                        <em className={`priority priority-${String(priority).toLowerCase()}`}>{priority}</em>
                                      </td>
                                      <td data-label="Status"><span className={getStepStatusClass(step.paused_at ? 'Paused' : step.status)}>{step.paused_at ? 'Paused' : step.status}</span></td>
                                      <td data-label="Action">
                                        {step.status === 'Completed'
                                          ? <button className="button staff-queue-open" type="button" onClick={() => openStep(step.id)}>View Job Order</button>
                                          : step.status === 'Pending' && !step.assigned_staff_id
                                          ? <button className="button staff-queue-open staff-queue-open-start" type="button" disabled={!staffData.profile.is_active || Boolean(acceptingStepId)} onClick={() => handleAcceptQueueStep(step.id)}>
                                            {acceptingStepId === step.id ? 'Accepting…' : 'Accept Job Order'}
                                          </button>
                                          : <button className={`button staff-queue-open ${step.status === 'In Progress' ? 'staff-queue-open-progress' : step.status === 'Needs Redo' ? 'staff-queue-open-redo' : 'staff-queue-open-start'}`} type="button" onClick={() => openStep(step.id)}>
                                            {step.status === 'In Progress' ? (step.paused_at ? 'Resume work' : 'Continue step') : step.status === 'Needs Redo' ? 'Review redo' : 'Open step'}
                                          </button>}
                                      </td>
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </div>
                        ) : queue.length || staffOrderRows.some(({ step }) => step.status === 'Completed') ? (
                          <div className="surface-card staff-state-card staff-queue-empty">
                            <strong>No queue items match your search or department filter.</strong>
                            <span>Try a different search or clear the department filter.</span>
                            <button className="button button-secondary" type="button" onClick={() => { setQueueSearch(''); setDepartmentFilter('all') }}>Clear filters</button>
                          </div>
                        ) : (
                          <div className="surface-card staff-state-card staff-queue-empty">
                            <strong>Your queue is clear.</strong>
                            <span>New steps for your assigned departments will appear here automatically.</span>
                          </div>
                        )}
                      </section>
                    </>
                  ) : (
                    <>
                      <div className="metric-grid staff-summary-grid">
                        <article className="metric-card">
                          <span className="metric-icon"><StaffIcon name="departments" /></span>
                          <span className="metric-copy"><span>Assigned departments</span><strong>{staffData.departments.length}</strong><small>Your current work areas</small></span>
                        </article>
                        <article className="metric-card">
                          <span className="metric-icon"><StaffIcon name="account" /></span>
                          <span className="metric-copy"><span>Account status</span><strong>{staffData.profile.is_active ? 'Active' : 'Inactive'}</strong><small>{staffData.profile.email}</small></span>
                        </article>
                      </div>
                      <section className="dashboard-section" aria-labelledby="department-list-heading">
                        <div className="section-heading">
                          <div><p className="eyebrow">CURRENT ASSIGNMENTS</p><h2 id="department-list-heading">Department coverage</h2></div>
                          <span className="count-chip">{staffData.departments.length} assigned</span>
                        </div>
                        {staffData.departments.length ? (
                          <div className="staff-grid">
                            {staffData.departments.map((department) => (
                              <article className="surface-card staff-workspace-department" key={department.id}>
                                <span className="metric-icon"><StaffIcon name="departments" /></span>
                                <div>
                                  <p className="eyebrow">DEPARTMENT {String(department.sort_order).padStart(2, '0')}</p>
                                  <h3>{department.name}</h3>
                                  <span className="staff-workspace-assigned">Assigned to you</span>
                                </div>
                              </article>
                            ))}
                          </div>
                        ) : (
                          <div className="surface-card staff-state-card">
                            No departments are assigned to your account yet. Ask an Admin or Secretary to assign your work areas.
                          </div>
                        )}
                      </section>
                    </>
                  )}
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
                      <span className={getStepStatusClass(stepDetails.step.status)}>{stepDetails.step.status}</span>
                      <strong>{stepDetails.step.department?.name || 'Department'} · Step {stepDetails.step.sequence}</strong>
                      <span>{stepDetails.order.customerName || 'Customer not specified'} · {stepDetails.order.service || 'Product not specified'}</span>
                    </div>
                    {isStepOverdue({ ...stepDetails.step, order: stepDetails.order }) && (
                      <p className="staff-queue-rejection">This Job Order is overdue. Due {formatDueDate(stepDetails.order.dueDate)}.</p>
                    )}
                    {stepDetails.step.reject_reason && stepDetails.step.status === 'Needs Redo' && (
                      <div className="staff-redo-reason"><strong>Needs redo</strong><p>{stepDetails.step.reject_reason}</p></div>
                    )}
                    {stepDetails.step.paused_at && (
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
                      <div className={`staff-update-stage ${selectedStepCompleted || submittingSelectedStep ? 'is-complete' : selectedStepStatus === 'In Progress' ? 'is-active' : ''}`}><b>2</b><span><strong>Add proof & update</strong><small>Attach photos and write your progress note.</small></span></div>
                      <div className={`staff-update-stage ${selectedStepCompleted ? 'is-complete' : submittingSelectedStep ? 'is-active' : ''}`}><b>3</b><span><strong>Submit update</strong><small>{selectedStepCompleted ? 'Submitted. The next department can start.' : 'Submit this step to notify the next department.'}</small></span></div>
                    </section>
                    <dl>
                      <div><dt>Service / product</dt><dd>{stepDetails.order.service || 'Not specified'}</dd></div>
                      <div><dt>Priority</dt><dd>{stepDetails.order.priority}</dd></div>
                      <div><dt>Due date & time</dt><dd>{formatDueDate(stepDetails.order.dueDate)}{stepDetails.order.dueTime ? ` · ${stepDetails.order.dueTime}` : ''}</dd></div>
                      <div><dt>Current department</dt><dd>{stepDetails.order.currentDepartment || stepDetails.step.department?.name || 'Not assigned'}</dd></div>
                      {stepDetails.order.createdOn && <div><dt>Created</dt><dd>{formatCreatedDate(stepDetails.order.createdOn)}</dd></div>}
                      {stepDetails.order.assignedDepartments.length > 0 && <div><dt>Production route</dt><dd>{stepDetails.order.assignedDepartments.join(' · ')}</dd></div>}
                    </dl>
                  </section>
                  {stepDetails.items.length > 0 && (
                    <section className="form-section">
                      <h3>Order specifications</h3>
                      <div className="staff-order-items-table-wrap"><table className="staff-order-items-table"><thead><tr><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Item</th></tr></thead><tbody>{stepDetails.items.map((item) => <tr key={`${item.item_index}-${item.item}`}><td>{item.quantity || '—'}</td><td>{item.unit || '—'}</td><td>{item.item || 'Item'}</td></tr>)}</tbody></table></div>
                    </section>
                  )}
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
                            <span>{proof.note || formatDueDate(proof.uploaded_at.slice(0, 10))}</span>
                          </a>
                        ))}
                      </div>
                    </section>
                  )}
                  {stepDetails.step.status === 'In Progress' && !stepDetails.step.paused_at && (
                    <section className="form-section">
                      <h3>2. Add proof and update</h3>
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
                      <label className="field">
                        <span className="field-label">Progress update for Secretary <small>(optional)</small></span>
                        <textarea rows="3" maxLength="2000" value={proofNote} onChange={(event) => setProofNote(event.target.value)} placeholder="Example: Lamination is complete; edges were checked and cleaned." />
                      </label>
                      <p className="staff-update-help">Your photos and note will be sent together when you submit this step.</p>
                    </section>
                  )}
                  {stepDetails.step.status === 'In Progress' && (
                    <section className="form-section">
                      {stepDetails.step.paused_at ? <>
                        <h3>Resume active work</h3>
                        <p className="staff-update-help">Waiting time is excluded from active processing duration until you resume.</p>
                        <button className="button button-primary" type="button" onClick={handleResumeStep} disabled={actionPending || !staffData.profile.is_active}>
                          {actionPending ? 'Resuming…' : 'Resume work'}
                        </button>
                      </> : <>
                        <h3>Waiting on a dependency?</h3>
                        <label className="field">
                          <span className="field-label">Pause reason</span>
                          <select value={pauseReason} onChange={(event) => setPauseReason(event.target.value)}>
                            <option>Waiting for materials</option>
                            <option>Waiting for another department</option>
                            <option>Equipment or workspace unavailable</option>
                            <option>Other operational delay</option>
                          </select>
                        </label>
                        <button className="button" type="button" onClick={handlePauseStep} disabled={actionPending || !staffData.profile.is_active}>
                          {actionPending ? 'Pausing…' : 'Pause work'}
                        </button>
                      </>}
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
                        ? 'Ready to send your update to the Secretary.'
                        : 'Attach at least one proof photo before submitting.'
                      : 'Each step is checked against your department assignment.'}
                  </span>
                  <span className="modal-spacer" />
                  {['Pending', 'Needs Redo'].includes(stepDetails.step.status) && (
                    <button className="button button-primary" type="button" onClick={handleStartStep} disabled={actionPending || !staffData.profile.is_active}>
                      {actionPending ? 'Starting…' : stepDetails.step.status === 'Needs Redo' ? 'Start redo work' : 'Start work'}
                    </button>
                  )}
                  {stepDetails.step.status === 'In Progress' && !stepDetails.step.paused_at && (
                    <button
                      className="button button-primary"
                      type="button"
                      onClick={handleCompleteStep}
                      disabled={actionPending || !(selectedFiles.length > 0 || stepDetails.proofs.some((proof) => new Date(proof.uploaded_at) >= new Date(stepDetails.step.started_at)))}
                    >
                      {actionPending ? 'Submitting…' : 'Submit update'}
                    </button>
                  )}
                </footer>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  )
}

export default StaffApp
