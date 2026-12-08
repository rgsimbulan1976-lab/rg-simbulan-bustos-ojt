import { useCallback, useEffect, useMemo, useState } from 'react'
import logo from '../viber_image_2026-12-01_13-03-53-342.png'
import { supabase } from '../lib/supabase'
import { getAppAccountStatus, getUserAppRole } from '../lib/appRole'
import { fetchCloudWorkspace } from '../secretary/supabaseStore'
import { StaffPage } from '../secretary/Dashboard'
import BrandLoading from '../shared/BrandLoading'
import AdminRecords from './AdminRecords.jsx'
import '../secretary/dashboard.css'
import './admin.css'

const SESSION_KEY = 'rgSimbulanSecretarySession'
const ADMIN_PAGE_KEY = 'rgSimbulanAdminPage'
const ADMIN_PAGES = ['Dashboard', 'User Management', 'Job Orders', 'Customers', 'Reports', 'Staff / Assignments', 'System Settings']

function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function Icon({ name }) {
  const paths = {
    dashboard: <><rect x="3.5" y="3.5" width="7" height="7" rx="1" /><rect x="13.5" y="3.5" width="7" height="7" rx="1" /><rect x="3.5" y="13.5" width="7" height="7" rx="1" /><rect x="13.5" y="13.5" width="7" height="7" rx="1" /></>,
    users: <><circle cx="9" cy="8" r="3" /><circle cx="17" cy="9" r="2.25" /><path d="M3.5 20v-1.5a5.5 5.5 0 0 1 11 0V20M14.5 14.5a4.5 4.5 0 0 1 6 4.2V20" /></>,
    orders: <><path d="M8 5H5.5v15h13V5H16M9 4h6v3H9zM8.5 11h7M8.5 15h7" /></>,
    customers: <><circle cx="12" cy="7.5" r="3.25" /><path d="M5 20v-1a7 7 0 0 1 14 0v1z" /></>,
    reports: <><path d="M4 20V4M4 20h17M8 16v-4h3v4M14 16V8h3v8M20 16V5" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19 12a7 7 0 0 0-.1-1l2-1.6-2-3.4-2.5 1a7 7 0 0 0-1.7-1L14.4 3h-4l-.4 3a7 7 0 0 0-1.7 1l-2.5-1-2 3.4 2 1.6a7 7 0 0 0 0 2l-2 1.6 2 3.4 2.5-1a7 7 0 0 0 1.7 1l.4 3h4l.4-3a7 7 0 0 0 1.7-1l2.5 1 2-3.4-2-1.6a7 7 0 0 0 .1-1Z" /></>,
    logout: <><path d="M10 4H5v16h5M14 8l4 4-4 4M8 12h10" /></>,
  }
  return <span className="icon"><svg viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg></span>
}

function UserActionIcon({ name }) {
  const paths = {
    edit: <><path d="m14 5 5 5M4 20l4.2-.9L19 8.3 15.7 5 4.9 15.8 4 20Z" /></>,
    active: <><circle cx="12" cy="12" r="8.5" /><path d="m8 12 2.5 2.5L16.5 9" /></>,
    inactive: <><circle cx="12" cy="12" r="8.5" /><path d="M8 12h8" /></>,
    reset: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.5 9a7 7 0 0 1 11.9-2L20 12M4 12l2.6 5a7 7 0 0 0 11.9-2" /></>,
  }
  return <svg className="admin-action-icon" viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>
}

function AccountSummaryIcon({ name }) {
  const paths = {
    accounts: <><rect x="4" y="5" width="16" height="14" rx="2" /><path d="M8 9h8M8 13h5" /></>,
    staff: <><circle cx="12" cy="8" r="3" /><path d="M5 19a7 7 0 0 1 14 0" /></>,
    secretaries: <><rect x="5" y="4" width="14" height="16" rx="2" /><path d="M8 8h8M8 12h8M8 16h4" /></>,
    inactive: <><circle cx="12" cy="12" r="8" /><path d="m9 9 6 6M15 9l-6 6" /></>,
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>
}

async function invoke(action, values = {}) {
  if (!supabase) throw new Error('Supabase is not configured.')
  const { data, error } = await supabase.functions.invoke('account-management', {
    body: { action, ...values },
  })
  if (error) {
    let responseError = typeof data?.error === 'string' ? data.error : ''
    if (!responseError && typeof error === 'object' && 'context' in error && error.context instanceof Response) {
      const responseBody = await error.context.clone().json().catch(() => null)
      responseError = typeof responseBody?.error === 'string' ? responseBody.error : ''
    }
    throw new Error(responseError || error.message || 'The account operation failed.')
  }
  if (!data?.success) throw new Error(data?.error || 'The account operation failed.')
  return data
}

const initials = (name = '') => name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()

export default function AdminApp() {
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('rgSimbulanTheme') === 'dark')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [authReady, setAuthReady] = useState(false)
  const [adminName, setAdminName] = useState('Administrator')
  const [profileOpen, setProfileOpen] = useState(false)
  const [notificationOpen, setNotificationOpen] = useState(false)
  const [dismissedNotificationKeys, setDismissedNotificationKeys] = useState(() => new Set())
  const [notificationWorkspace, setNotificationWorkspace] = useState(null)
  const [notificationWorkspaceError, setNotificationWorkspaceError] = useState('')
  const [page, setPage] = useState(() => {
    const savedPage = sessionStorage.getItem(ADMIN_PAGE_KEY)
    return ADMIN_PAGES.includes(savedPage) ? savedPage : 'User Management'
  })
  const [accounts, setAccounts] = useState([])
  const [departments, setDepartments] = useState([])
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const [noticeType, setNoticeType] = useState('success')
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('All')
  const [statusFilter, setStatusFilter] = useState('All')
  const [modal, setModal] = useState(null)
  const [editing, setEditing] = useState(null)
  const [savedSnapshot, setSavedSnapshot] = useState('')
  const [confirmClose, setConfirmClose] = useState(false)
  const [confirmAction, setConfirmAction] = useState(null)
  const [isPasswordVisible, setIsPasswordVisible] = useState(false)
  const [isResetPasswordVisible, setIsResetPasswordVisible] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    displayName: '', email: '', password: '', role: 'Secretary', isActive: true, departmentIds: [],
  })
  const [errors, setErrors] = useState({})

  useEffect(() => {
    let active = true
    async function verify() {
      if (!supabase) {
        window.location.replace('/')
        return
      }
      const { data: { user }, error } = await supabase.auth.getUser()
      if (!active) return
      if (error || !user || getUserAppRole(user) !== 'admin') {
        sessionStorage.removeItem(SESSION_KEY)
        window.location.replace('/')
        return
      }
      const status = await getAppAccountStatus(supabase, user)
      if (!status.isActive) {
        await supabase.auth.signOut()
        sessionStorage.removeItem(SESSION_KEY)
        window.location.replace('/')
        return
      }
      const { data: profile } = await supabase.from('app_accounts').select('display_name').eq('user_id', user.id).maybeSingle()
      if (!active) return
      const candidateName = profile?.display_name || user.user_metadata?.display_name || user.user_metadata?.full_name
      setAdminName(candidateName && candidateName !== 'Administrator' ? candidateName : user.email?.split('@')[0] || 'Account')
      setAuthReady(true)
    }
    verify()
    return () => { active = false }
  }, [])

  useEffect(() => {
    localStorage.setItem('rgSimbulanTheme', darkMode ? 'dark' : 'light')
  }, [darkMode])

  useEffect(() => {
    sessionStorage.setItem(ADMIN_PAGE_KEY, page)
  }, [page])

  async function refresh() {
    setLoading(true)
    try {
      const [accountsResult, departmentsResult, assignmentsResult] = await Promise.all([
        supabase.from('app_accounts')
          .select('user_id,email,display_name,role,is_active,created_at')
          .order('display_name'),
        supabase.from('departments')
          .select('id,name,is_active')
          .eq('is_active', true)
          .order('sort_order'),
        supabase.from('staff_departments')
          .select('staff_id,department_id,departments(name)'),
      ])
      const queryError = accountsResult.error || departmentsResult.error || assignmentsResult.error
      if (queryError) throw queryError
      const departmentNamesByStaff = new Map()
      for (const assignment of assignmentsResult.data || []) {
        const names = departmentNamesByStaff.get(assignment.staff_id) || []
        if (assignment.departments?.name) names.push(assignment.departments.name)
        departmentNamesByStaff.set(assignment.staff_id, names)
      }
      setAccounts((accountsResult.data || []).map((account) => ({
        id: account.user_id,
        email: account.email,
        displayName: account.display_name,
        role: account.role,
        isActive: account.is_active,
        createdAt: account.created_at,
        departments: account.role === 'staff' ? (departmentNamesByStaff.get(account.user_id) || []) : [],
      })))
      setDepartments(departmentsResult.data || [])
    } catch (error) {
      setNoticeType('error')
      const errorText = String(error?.message || error || '')
      const missingAccountsTable = error?.status === 404
        && errorText.toLowerCase().includes('app_accounts')
      setNotice(missingAccountsTable
        ? 'The app_accounts table is missing. Run supabase/017_admin_account_management.sql in the SQL Editor for the same Supabase project, then refresh this page.'
        : error instanceof Error ? error.message : 'Unable to load accounts.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (authReady) refresh()
  }, [authReady])

  useEffect(() => {
    if (!authReady) return undefined
    let active = true
    fetchCloudWorkspace()
      .then((workspace) => {
        if (active) {
          setNotificationWorkspace(workspace)
          setNotificationWorkspaceError('')
        }
      })
      .catch((error) => {
        if (active) setNotificationWorkspaceError(error instanceof Error ? error.message : 'Unable to load order alerts.')
      })
    return () => { active = false }
  }, [authReady])

  const handleWorkspaceChange = useCallback((workspace) => {
    setNotificationWorkspace(workspace)
    setNotificationWorkspaceError('')
  }, [])

  const manageableAccounts = useMemo(
    () => accounts.filter((account) => account.role !== 'admin'),
    [accounts],
  )

  const filteredAccounts = useMemo(() => {
    const role = roleFilter.toLowerCase()
    const status = statusFilter.toLowerCase()
    const normalizedSearch = search.trim().toLowerCase()
    const rows = manageableAccounts.filter((account) => {
      const matchesSearch = !normalizedSearch
        || account.displayName?.toLowerCase().includes(normalizedSearch)
        || account.email?.toLowerCase().includes(normalizedSearch)
      const matchesRole = roleFilter === 'All' || account.role === role
      const matchesStatus = statusFilter === 'All'
        || (status === 'active' ? account.isActive : !account.isActive)
      return matchesSearch && matchesRole && matchesStatus
    })
    return rows.sort((left, right) => (left.displayName || left.email).localeCompare(right.displayName || right.email))
  }, [manageableAccounts, search, roleFilter, statusFilter])

  const metrics = useMemo(() => ({
    total: manageableAccounts.length,
    activeStaff: manageableAccounts.filter((account) => account.role === 'staff' && account.isActive).length,
    activeSecretaries: manageableAccounts.filter((account) => account.role === 'secretary' && account.isActive).length,
    inactive: manageableAccounts.filter((account) => !account.isActive).length,
  }), [manageableAccounts])

  const notificationOrders = useMemo(() => {
    const now = new Date()
    const today = localDateKey(now)
    now.setDate(now.getDate() + Number(notificationWorkspace?.settings?.reminderDays ?? 2))
    const reminderDate = localDateKey(now)
    return (notificationWorkspace?.orders || [])
      .filter((order) => {
        if (order.isDraft || ['Completed', 'Cancelled'].includes(order.status)) return false
        const dueDate = String(order.dueDate || '')
        return (dueDate && dueDate < today)
          || (dueDate && dueDate <= reminderDate)
          || !order.assignedTo
      })
      .sort((left, right) => String(left.dueDate || '').localeCompare(String(right.dueDate || '')))
  }, [notificationWorkspace])
  const notificationItems = useMemo(() => notificationOrders.map((order) => {
    const dueDate = String(order.dueDate || '')
    const today = localDateKey(new Date())
    const alert = dueDate && dueDate < today ? 'Overdue'
      : dueDate === today ? 'Due today'
        : !order.assignedTo ? 'Needs assignment' : 'Due soon'
    return { order, alert, key: `${order.id}:${alert}` }
  }), [notificationOrders])
  const visibleNotificationItems = notificationItems.filter(({ key }) => !dismissedNotificationKeys.has(key))

  function openCreate() {
    const next = { displayName: '', email: '', password: '', role: 'Secretary', isActive: true, departmentIds: [] }
    setForm(next)
    setSavedSnapshot(JSON.stringify(next))
    setErrors({})
    setEditing(null)
    setModal('create')
  }

  function openEdit(account) {
    const next = {
      displayName: account.displayName || '',
      email: account.email || '',
      password: '',
      role: account.role === 'staff' ? 'Staff' : account.role === 'secretary' ? 'Secretary' : 'Admin',
      isActive: account.isActive,
      departmentIds: account.isActive
        ? departments
          .filter((department) => account.departments.includes(department.name))
          .map((department) => department.id)
        : [],
    }
    setForm(next)
    setSavedSnapshot(JSON.stringify(next))
    setErrors({})
    setEditing(account)
    setModal('edit')
  }

  function setAccountActive(isActive) {
    setForm((current) => ({
      ...current,
      isActive,
      departmentIds: isActive ? current.departmentIds : [],
    }))
  }

  function requestClose() {
    if (modal === 'edit') {
      setModal(null)
      setConfirmClose(false)
      return
    }
    if (JSON.stringify(form) !== savedSnapshot) setConfirmClose(true)
    else setModal(null)
  }

  async function submitAccount(event) {
    event.preventDefault()
    const nextErrors = {}
    if (!form.displayName.trim()) nextErrors.displayName = 'Display name is required.'
    if (!form.email.trim() || !/^.+@.+\..+$/.test(form.email.trim())) nextErrors.email = 'Enter a valid email address.'
    if (!editing && form.password.length < 8) nextErrors.password = 'Password must be at least 8 characters.'
    if (form.role === 'Staff' && form.isActive && form.departmentIds.length === 0) nextErrors.departments = 'Select at least one available department for active staff.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    setSaving(true)
    try {
      if (editing) {
        await invoke('update_user', {
          userId: editing.id,
          displayName: form.displayName.trim(),
          role: form.role.toLowerCase(),
          isActive: form.isActive,
          departmentIds: form.role === 'Staff' ? form.departmentIds : [],
        })
        setNotice('Account updated successfully.')
      } else {
        await invoke('create_user', {
          displayName: form.displayName.trim(),
          email: form.email.trim(),
          password: form.password,
          role: form.role.toLowerCase(),
          isActive: form.isActive,
          departmentIds: form.role === 'Staff' ? form.departmentIds : [],
        })
        setNotice('Account created successfully.')
      }
      setNoticeType('success')
      setModal(null)
      await refresh()
      setConfirmClose(false)
      setModal(null)
    } catch (error) {
      setNoticeType('error')
      setNotice(error instanceof Error ? error.message : 'Unable to save account.')
    } finally {
      setSaving(false)
    }
  }

  async function runAction(action, account, extra = {}) {
    setSaving(true)
    try {
      await invoke(action, { userId: account.id, ...extra })
      setNotice(action === 'reset_password'
        ? 'Password reset successfully.'
        : extra.isActive === false
          ? 'Account archived. You can restore it later.'
          : extra.isActive === true
            ? 'Account restored.'
            : 'Account status updated.')
      setNoticeType('success')
      setConfirmAction(null)
      await refresh()
    } catch (error) {
      setNoticeType('error')
      setNotice(error instanceof Error ? error.message : 'Unable to complete account action.')
    } finally {
      setSaving(false)
    }
  }

  async function logout() {
    if (supabase) await supabase.auth.signOut()
    sessionStorage.removeItem(SESSION_KEY)
    window.location.replace('/')
  }

  if (!authReady) return <BrandLoading />

  return (
    <div className={`dashboard-shell admin-shell ${mobileNavOpen ? 'mobile-nav-open' : ''} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`} data-theme={darkMode ? 'dark' : 'light'}>
      {mobileNavOpen && <button className="sidebar-scrim" type="button" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
      <aside className="app-sidebar">
        <a className="brand-lockup" href="#dashboard" onClick={(event) => { event.preventDefault(); setPage('Dashboard') }}>
          <img src={logo} alt="Simbulan Industries Philippines, Inc." />
          <strong>Admin Management</strong>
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
        <div className="sidebar-label">ADMINISTRATION</div>
        <nav className="primary-nav" aria-label="Admin navigation">
          {[
            ['Dashboard', 'dashboard'],
            ['User Management', 'users'],
            ['Job Orders', 'orders'],
            ['Customers', 'customers'],
            ['Reports', 'reports'],
            ['Staff / Assignments', 'users'],
          ].map(([label, icon]) => (
            <button type="button" key={label} className={`nav-link ${page === label ? 'nav-active' : ''}`} onClick={() => { setPage(label); setMobileNavOpen(false) }}>
              <Icon name={icon} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><span>Need a hand?</span><small>Manage access and production teams here.</small><button type="button" onClick={() => setNotice('Account management help is available from your system administrator.')}>Open guide <b>→</b></button></div>
        </div>
      </aside>

      <main className="dashboard-main admin-main">
        <header className="topbar">
          <button className="mobile-menu" type="button" aria-label="Open navigation" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen((open) => !open)}>☰</button>
          <div className="breadcrumb"><span>Administration</span><b>/</b><strong>{page}</strong></div>
          <div className="topbar-actions">
            <div className="popover-anchor">
              <button
                className="top-icon-button notification-button"
                type="button"
                aria-label={`${visibleNotificationItems.length} order notifications`}
                aria-expanded={notificationOpen}
                onClick={() => setNotificationOpen((open) => !open)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
                {visibleNotificationItems.length > 0 && <i>{Math.min(visibleNotificationItems.length, 9)}</i>}
              </button>
              {notificationOpen && <div className="popover notification-popover">
                <strong>Notifications</strong>
                <small>{notificationWorkspaceError || (notificationWorkspace ? `${visibleNotificationItems.length} order alerts need attention` : 'Loading order alerts...')}</small>
                {visibleNotificationItems.slice(0, 5).map(({ order, alert, key }) => {
                  const label = order.number || 'Job order'
                  return <div className="notification-entry" key={key}>
                    <button className="notification-item-open" type="button" onClick={() => { setPage('Job Orders'); setNotificationOpen(false) }}>
                      <span className="notification-dot" /><span className="notification-item-copy">{alert}<small>{label} · {order.customerName || 'Customer not set'}</small></span>
                    </button>
                    <button className="notification-dismiss" type="button" aria-label={`Dismiss ${alert.toLowerCase()} alert for ${label}`} onClick={() => setDismissedNotificationKeys((current) => new Set(current).add(key))}>×</button>
                  </div>
                })}
                {notificationWorkspace && !notificationWorkspaceError && !visibleNotificationItems.length && <p>You're all caught up.</p>}
              </div>}
            </div>
            <div className="popover-anchor">
              <button className="profile-button" type="button" aria-expanded={profileOpen} onClick={() => setProfileOpen((open) => !open)}>
                <span className="avatar">{initials(adminName)}</span>
                <span><strong>{adminName}</strong><small>Administrator</small></span>
              </button>
              {profileOpen && (
                <div className="popover profile-popover">
                  <strong>{adminName}</strong>
                  <small>Administrator account</small>
                  <button
                    className={`profile-theme-toggle ${darkMode ? 'is-on' : ''}`}
                    type="button"
                    aria-label={`Switch to ${darkMode ? 'light' : 'dark'} mode`}
                    onClick={() => setDarkMode((mode) => !mode)}
                  >
                    <span>Appearance</span>
                    <span className="theme-symbol" aria-hidden="true">
                      {darkMode
                        ? <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
                        : <svg viewBox="0 0 24 24"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z" /></svg>}
                    </span>
                  </button>
                  <button type="button" onClick={() => { setPage('System Settings'); setProfileOpen(false) }}>Account settings</button>
                  <button type="button" onClick={logout}>Sign out</button>
                </div>
              )}
            </div>
          </div>
        </header>
        {page === 'User Management' ? (
          <div className="page-content admin-page user-management-page">
            <header className="admin-header">
              <div><span className="admin-eyebrow">ADMINISTRATION</span><h1>User management</h1><p>Create and manage Secretary and Staff system accounts.</p></div>
            </header>

            {notice && <div className={`admin-notice ${noticeType}`} role="status">{notice}<button type="button" aria-label="Dismiss" onClick={() => setNotice('')}>×</button></div>}

            <section className="admin-metrics" aria-label="Account summary">
              <article>
                <span className="admin-metric-icon"><AccountSummaryIcon name="accounts" /></span>
                <span>Total accounts</span><strong>{metrics.total}</strong><small>All managed users</small>
              </article>
              <article>
                <span className="admin-metric-icon"><AccountSummaryIcon name="staff" /></span>
                <span>Active staff</span><strong>{metrics.activeStaff}</strong><small>Production team members</small>
              </article>
              <article>
                <span className="admin-metric-icon"><AccountSummaryIcon name="secretaries" /></span>
                <span>Active secretaries</span><strong>{metrics.activeSecretaries}</strong><small>Operations coordinators</small>
              </article>
              <article>
                <span className="admin-metric-icon"><AccountSummaryIcon name="inactive" /></span>
                <span>Inactive accounts</span><strong>{metrics.inactive}</strong><small>Access currently paused</small>
              </article>
            </section>

            <section className="admin-panel">
              <div className="admin-toolbar">
                <label className="admin-search"><span className="sr-only">Search accounts</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name or email" /></label>
                <label><span className="sr-only">Filter role</span><select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}><option>All</option><option>Secretary</option><option>Staff</option></select></label>
                <label><span className="sr-only">Filter status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option>All</option><option>Active</option><option>Inactive</option></select></label>
                <button className="admin-primary admin-toolbar-create" type="button" onClick={openCreate}>+ Create account</button>
              </div>

              {loading ? <div className="admin-empty">Loading accounts...</div> : filteredAccounts.length === 0 ? (
                <div className="admin-empty"><strong>No accounts found</strong><span>Try changing the search or filters.</span></div>
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead><tr><th>User</th><th>Email</th><th>Role</th><th>Departments</th><th>Account status</th><th>Created date</th><th>Actions</th></tr></thead>
                    <tbody>{filteredAccounts.map((account) => (
                      <tr key={account.id}>
                        <td><div className="admin-user-cell"><span className="admin-avatar">{initials(account.displayName || account.email)}</span><strong>{account.displayName || 'Unnamed user'}</strong></div></td>
                        <td>{account.email}</td>
                        <td><span className={`role-pill ${account.role}`}>{account.role}</span></td>
                        <td>{account.role === 'staff' ? (account.departments.join(', ') || 'None') : '—'}</td>
                        <td><span className={`status-pill ${account.isActive ? 'active' : 'inactive'}`}>{account.isActive ? 'Active' : 'Inactive'}</span></td>
                        <td>{account.createdAt ? new Date(account.createdAt).toLocaleDateString() : '—'}</td>
                        <td><div className="admin-actions">
                          <details className="admin-action-menu">
                            <summary className="admin-action-trigger">Actions<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg></summary>
                            <div className="admin-action-menu-list">
                              <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); openEdit(account) }}><UserActionIcon name="edit" />Edit</button>
                              {account.role !== 'admin' && <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); setConfirmAction({ kind: 'active', account }) }}><UserActionIcon name={account.isActive ? 'inactive' : 'active'} />{account.isActive ? 'Archive account' : 'Restore account'}</button>}
                              {account.role !== 'admin' && <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); setConfirmAction({ kind: 'reset', account }) }}><UserActionIcon name="reset" />Reset password</button>}
                            </div>
                          </details>
                        </div></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        ) : ['Dashboard', 'Job Orders', 'Customers', 'Reports'].includes(page) ? (
          <AdminRecords
            page={page}
            accounts={accounts}
            onNavigate={setPage}
            onWorkspaceChange={handleWorkspaceChange}
            onNotice={(message, type) => { setNoticeType(type); setNotice(message) }}
          />
        ) : page === 'Staff / Assignments' ? (
          notificationWorkspace
            ? <div className="page-content"><StaffPage workspace={notificationWorkspace} onOpenOrder={() => setPage('Job Orders')} /></div>
            : <div className="page-content admin-page"><header className="admin-header"><div><span className="admin-eyebrow">TEAM</span><h1>Staff & assignments</h1><p>Workload and open assignments by team member.</p></div></header><section className="admin-panel admin-placeholder">{notificationWorkspaceError || 'Loading staff assignments...'}</section></div>
        ) : (
          <div className="page-content admin-page"><header className="admin-header"><div><span className="admin-eyebrow">ADMINISTRATION</span><h1>{page}</h1><p>Manage system-wide administration preferences.</p></div></header><section className="admin-panel admin-placeholder"><p>System settings are available here for future configuration.</p></section></div>
        )}
      </main>

      {modal && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && requestClose()}>
          <div className="admin-modal" role="dialog" aria-modal="true" aria-labelledby="account-modal-title">
            <div className="modal-header"><div><span>{modal === 'create' ? 'NEW ACCOUNT' : 'ACCOUNT DETAILS'}</span><h2 id="account-modal-title">{modal === 'create' ? 'Create account' : 'Edit account'}</h2></div><button type="button" aria-label="Close" onClick={requestClose}>×</button></div>
            <form onSubmit={submitAccount}>
              <div className="admin-form-grid">
                <label><span>Display name</span><input value={form.displayName} onChange={(event) => setForm({ ...form, displayName: event.target.value })} />{errors.displayName && <small className="field-error">{errors.displayName}</small>}</label>
                <label><span>Email address</span><input type="email" disabled={Boolean(editing)} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />{errors.email && <small className="field-error">{errors.email}</small>}</label>
                {!editing && <label><span>Password</span><div className="admin-password-input"><input type={isPasswordVisible ? 'text' : 'password'} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /><button className="admin-visibility-toggle" type="button" aria-label={isPasswordVisible ? 'Hide password' : 'Show password'} aria-pressed={isPasswordVisible} onClick={() => setIsPasswordVisible((visible) => !visible)}>{isPasswordVisible ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18M10.6 10.7a2 2 0 0 0 2.7 2.7M9.9 5.1A10.8 10.8 0 0 1 12 4.9c5.2 0 8.7 4.4 9.7 6.1a2 2 0 0 1 0 2c-.4.7-1.2 1.8-2.3 2.8M6.6 6.6C4.1 8.2 2.7 10.7 2.3 11.4a2 2 0 0 0 0 2C3.3 15 6.8 19.1 12 19.1c1.3 0 2.4-.2 3.4-.6" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.3 12.4a2 2 0 0 1 0-.8C3.3 10 6.8 4.9 12 4.9s8.7 5.1 9.7 6.7a2 2 0 0 1 0 .8c-1 1.6-4.5 6.7-9.7 6.7S3.3 14 2.3 12.4Z" /><circle cx="12" cy="12" r="3" /></svg>}</button></div>{errors.password && <small className="field-error">{errors.password}</small>}</label>}
                {modal === 'create' && <label><span>Role</span><select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}><option>Secretary</option><option>Staff</option></select></label>}
                {modal === 'edit' && editing?.role !== 'admin' && <label><span>Role</span><select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}><option>Secretary</option><option>Staff</option></select></label>}
                {modal === 'edit' && editing?.role === 'admin' && <label><span>Role</span><input value="Admin" disabled /></label>}
                {editing && <label className="account-status-field"><span>Account status</span><select value={form.isActive ? 'Active' : 'Inactive'} onChange={(event) => setAccountActive(event.target.value === 'Active')}><option>Active</option><option>Inactive</option></select></label>}
              </div>
              {form.role === 'Staff' && (
                <fieldset className="department-field" aria-describedby={errors.departments ? 'staff-department-error' : 'staff-department-help'}>
                  <legend>Assign departments</legend>
                  <small id="staff-department-help">{form.isActive ? 'Each department can be assigned to one active staff member. Departments assigned to active staff are unavailable.' : 'Inactive staff do not hold departments. Activate this account to assign available departments.'}</small>
                  {departments.length ? (
                    <div role="group" aria-label="Staff departments">
                      {departments.map((department) => {
                        const checked = form.departmentIds.includes(department.id)
                        const departmentOwner = accounts.find((account) => account.role === 'staff'
                          && account.isActive
                          && account.id !== editing?.id
                          && account.departments.includes(department.name))
                        const disabled = !form.isActive || Boolean(departmentOwner)
                        return (
                          <label className={`department-option ${checked ? 'is-selected' : ''} ${disabled ? 'is-disabled' : ''}`} key={department.id}>
                            <input
                              type="checkbox"
                              value={department.id}
                              checked={checked}
                              disabled={disabled}
                              onChange={(event) => setForm({
                                ...form,
                                departmentIds: event.target.checked
                                  ? [...form.departmentIds, department.id]
                                  : form.departmentIds.filter((id) => id !== department.id),
                              })}
                            />
                            <span>{department.name}{departmentOwner ? ` — assigned to ${departmentOwner.displayName || departmentOwner.email}` : ''}</span>
                          </label>
                        )
                      })}
                    </div>
                  ) : <p className="department-empty">No active departments are available. Run the staff workflow migration first.</p>}
                  {errors.departments && <small id="staff-department-error" className="field-error">{errors.departments}</small>}
                </fieldset>
              )}
              {modal === 'create' && <label className="account-status-field"><span>Account status</span><select value={form.isActive ? 'Active' : 'Inactive'} onChange={(event) => setAccountActive(event.target.value === 'Active')}><option>Active</option><option>Inactive</option></select></label>}
              <div className="modal-actions"><button type="button" className="admin-secondary" onClick={requestClose}>Cancel</button><button type="submit" className="admin-primary" disabled={saving}>{saving ? 'Saving...' : modal === 'create' ? 'Create account' : 'Save changes'}</button></div>
            </form>
          </div>
        </div>
      )}

      {confirmClose && (
        <div className="modal-backdrop discard-confirm-backdrop" role="presentation">
          <section className="confirm-modal discard-confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="discard-confirm-title" aria-describedby="discard-confirm-description">
            <span className="discard-confirm-icon" aria-hidden="true">!</span>
            <div className="discard-confirm-copy">
              <span className="admin-eyebrow">UNSAVED CHANGES</span>
              <h2 id="discard-confirm-title">Discard your changes?</h2>
              <p id="discard-confirm-description">The account details you entered will be lost if you leave this form.</p>
            </div>
            <div className="discard-confirm-actions">
              <button type="button" className="admin-secondary" autoFocus onClick={() => setConfirmClose(false)}>Keep editing</button>
              <button type="button" className="discard-confirm-danger" onClick={() => { setConfirmClose(false); setModal(null) }}>Discard changes</button>
            </div>
          </section>
        </div>
      )}

      {confirmAction && (
        <div className="modal-backdrop"><div className="confirm-modal" role="alertdialog" aria-modal="true">
          <h2>{confirmAction.kind === 'reset' ? 'Reset password?' : `${confirmAction.account.isActive ? 'Archive' : 'Restore'} account?`}</h2>
          {confirmAction.kind === 'reset' ? (
            <label className="reset-password"><span>New password</span><div className="admin-password-input"><input type={isResetPasswordVisible ? 'text' : 'password'} id="reset-password-input" minLength="8" /><button className="admin-visibility-toggle" type="button" aria-label={isResetPasswordVisible ? 'Hide password' : 'Show password'} aria-pressed={isResetPasswordVisible} onClick={() => setIsResetPasswordVisible((visible) => !visible)}>{isResetPasswordVisible ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18M10.6 10.7a2 2 0 0 0 2.7 2.7M9.9 5.1A10.8 10.8 0 0 1 12 4.9c5.2 0 8.7 4.4 9.7 6.1a2 2 0 0 1 0 2c-.4.7-1.2 1.8-2.3 2.8M6.6 6.6C4.1 8.2 2.7 10.7 2.3 11.4a2 2 0 0 0 0 2C3.3 15 6.8 19.1 12 19.1c1.3 0 2.4-.2 3.4-.6" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.3 12.4a2 2 0 0 1 0-.8C3.3 10 6.8 4.9 12 4.9s8.7 5.1 9.7 6.7a2 2 0 0 1 0 .8c-1 1.6-4.5 6.7-9.7 6.7S3.3 14 2.3 12.4Z" /><circle cx="12" cy="12" r="3" /></svg>}</button></div></label>
          ) : <p>{confirmAction.account.isActive
            ? `${confirmAction.account.email} will be archived, signed out, and retained so it can be restored later. Its department assignments will be released.`
            : `${confirmAction.account.email} will be restored. For staff accounts, assign an available department in Edit account before restoring.`}</p>}
          <div className="modal-actions"><button type="button" className="admin-secondary" onClick={() => setConfirmAction(null)}>Cancel</button><button type="button" className="admin-primary" disabled={saving} onClick={() => {
            if (confirmAction.kind === 'reset') {
              const password = document.getElementById('reset-password-input')?.value || ''
              if (password.length < 8) { setNoticeType('error'); setNotice('Password must be at least 8 characters.'); return }
              runAction('reset_password', confirmAction.account, { password })
            } else runAction('set_user_active', confirmAction.account, { isActive: !confirmAction.account.isActive })
          }}>{confirmAction.kind === 'reset' ? 'Reset password' : confirmAction.account.isActive ? 'Archive account' : 'Restore account'}</button></div>
        </div></div>
      )}
    </div>
  )
}
