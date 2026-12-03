export const STORAGE_KEY = 'rgSimbulanJobOrdering.v7'

export const ORDER_STATUSES = [
  'New',
  'Confirmed',
  'In Progress',
  'Quality Check',
  'Ready for Delivery',
  'Completed',
  'On Hold',
  'Cancelled',
]

export const CUSTOMERS_SEED = [
  { id: 'cus-1', name: 'Simbulan Residence', phone: '0917 555 0101', email: 'simbulan.residence@example.com', address: 'Quezon City' },
  { id: 'cus-2', name: 'Northstar Hotel', phone: '0917 555 0102', email: 'purchasing@northstar.example.com', address: 'Makati City' },
  { id: 'cus-3', name: 'Mara Villanueva', phone: '0917 555 0103', email: 'mara.v@example.com', address: 'Pasig City' },
  { id: 'cus-4', name: 'Cedar & Co.', phone: '0917 555 0104', email: 'hello@cedar.example.com', address: 'Taguig City' },
  { id: 'cus-5', name: 'Alfonso Reyes', phone: '0917 555 0105', email: 'alfonso.r@example.com', address: 'Mandaluyong City' },
  { id: 'cus-6', name: 'Luna Café', phone: '0917 555 0106', email: 'orders@lunacafe.example.com', address: 'Marikina City' },
  { id: 'cus-7', name: 'Brightview Clinic', phone: '0917 555 0107', email: 'admin@brightview.example.com', address: 'Pasay City' },
  { id: 'cus-8', name: 'Daniel Cruz', phone: '0917 555 0108', email: 'daniel.c@example.com', address: 'Manila' },
]

export const STAFF_SEED = [
  { id: 'staff-1', name: 'Maria Santos', role: 'Production lead', initials: 'MS', color: 'violet' },
  { id: 'staff-2', name: 'Joel Garcia', role: 'CNC operator', initials: 'JG', color: 'blue' },
  { id: 'staff-3', name: 'Ana Reyes', role: 'Finishing specialist', initials: 'AR', color: 'amber' },
  { id: 'staff-4', name: 'Paolo Lim', role: 'Assembly lead', initials: 'PL', color: 'green' },
  { id: 'staff-5', name: 'Rica Mendoza', role: 'Delivery coordinator', initials: 'RM', color: 'rose' },
]

const ORDER_NAMES = [
  ['Reception counter', 'Custom Furniture', 118000],
  ['Oak dining table', 'Furniture Repair', 24500],
  ['Hotel room wardrobes', 'Custom Furniture', 86000],
  ['Café wall shelving', 'Carpentry', 38200],
  ['Clinic waiting chairs', 'Upholstery', 51600],
  ['Conference table', 'Custom Furniture', 74000],
  ['Kitchen cabinet set', 'Cabinetry', 93000],
  ['Solid wood door', 'Carpentry', 29700],
  ['Display cabinets', 'Custom Furniture', 64200],
  ['Office workstation', 'Custom Furniture', 44800],
  ['Bench upholstery', 'Upholstery', 18300],
  ['Bed frame repair', 'Furniture Repair', 12600],
  ['CNC-cut panels', 'CNC Services', 33600],
  ['Retail display stand', 'Custom Furniture', 57200],
  ['Dining chair set', 'Furniture Repair', 22100],
  ['Reception desk', 'Custom Furniture', 79800],
  ['Wall-mounted cabinets', 'Cabinetry', 41400],
  ['Outdoor lounge set', 'Upholstery', 68500],
  ['Vanity cabinet', 'Cabinetry', 26400],
  ['Conference room credenza', 'Custom Furniture', 53900],
  ['Wooden partition panels', 'Carpentry', 31200],
  ['Restaurant booth seating', 'Upholstery', 89500],
  ['Executive desk restoration', 'Furniture Repair', 46700],
  ['Hotel lobby side tables', 'Custom Furniture', 35800],
]

const SEED_STATUSES = [
  'New', 'Confirmed', 'In Progress', 'Quality Check', 'Ready for Delivery', 'Completed',
  'In Progress', 'Confirmed', 'On Hold', 'New', 'Completed', 'In Progress',
  'Quality Check', 'Confirmed', 'Ready for Delivery', 'New', 'In Progress',
  'Cancelled', 'Confirmed', 'Completed', 'Quality Check', 'In Progress',
  'New', 'Ready for Delivery',
]

const DEPARTMENT_SEED = [
  ['LAMINATION', 'CNC', 'MILLING', 'ASSEMBLY', 'FINISHING'],
  ['CNC', 'MILLING', 'ASSEMBLY', 'FINISHING'],
  ['MILLING', 'ASSEMBLY', 'FINISHING'],
  ['ASSEMBLY', 'FINISHING'],
  ['LAMINATION', 'ASSEMBLY', 'FINISHING'],
  ['UPHOLSTERY', 'ASSEMBLY', 'FINISHING'],
  ['LAMINATION', 'CNC', 'ASSEMBLY', 'FINISHING'],
  ['LAMINATION', 'MILLING', 'ASSEMBLY', 'FINISHING'],
  ['METALWORK', 'ASSEMBLY', 'FINISHING'],
  ['GLASSWORK', 'ASSEMBLY', 'FINISHING'],
  ['STONEWORK', 'ASSEMBLY', 'FINISHING'],
  ['LAMINATION', 'CNC', 'MILLING', 'ASSEMBLY', 'FINISHING'],
  ['CNC', 'MILLING', 'ASSEMBLY', 'FINISHING'],
  ['UPHOLSTERY', 'ASSEMBLY', 'FINISHING'],
  ['METALWORK', 'GLASSWORK', 'ASSEMBLY', 'FINISHING'],
  ['LAMINATION', 'CNC', 'MILLING', 'ASSEMBLY', 'FINISHING'],
  ['LAMINATION', 'ASSEMBLY', 'FINISHING'],
  ['UPHOLSTERY', 'ASSEMBLY', 'FINISHING'],
  ['STONEWORK', 'ASSEMBLY', 'FINISHING'],
  ['LAMINATION', 'CNC', 'MILLING', 'ASSEMBLY', 'FINISHING'],
  ['LAMINATION', 'CNC', 'ASSEMBLY', 'FINISHING'],
  ['MILLING', 'ASSEMBLY', 'FINISHING'],
  ['UPHOLSTERY', 'ASSEMBLY', 'FINISHING'],
  ['GLASSWORK', 'STONEWORK', 'ASSEMBLY', 'FINISHING'],
]

const dateOffset = (offset) => {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return localDateISO(date)
}

const today = dateOffset(0)

const demoProofImage = (department, detail, tone) => `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640"><defs><linearGradient id="g" x1="0" x2="1"><stop stop-color="${tone}"/><stop offset="1" stop-color="#132d20"/></linearGradient></defs><rect width="960" height="640" fill="url(#g)"/><rect x="54" y="54" width="852" height="532" rx="24" fill="#ffffff" fill-opacity=".12" stroke="#ffffff" stroke-opacity=".42"/><path d="M122 430 320 245l142 118 132-100 244 167v92H122z" fill="#ffffff" fill-opacity=".22"/><circle cx="242" cy="202" r="48" fill="#ffffff" fill-opacity=".55"/><text x="122" y="140" fill="#ffffff" font-family="Arial, sans-serif" font-size="27" font-weight="700" letter-spacing="5">COMPLETION PROOF</text><text x="122" y="503" fill="#ffffff" font-family="Arial, sans-serif" font-size="54" font-weight="700">${department}</text><text x="122" y="548" fill="#ffffff" font-family="Arial, sans-serif" font-size="26" opacity=".86">${detail}</text></svg>`)}`

function localDateISO(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export const ORDERS_SEED = ORDER_NAMES.map(([service, type, price], index) => {
  const status = SEED_STATUSES[index]
  const customer = CUSTOMERS_SEED[index % CUSTOMERS_SEED.length]
  const dueOffset = [-4, 0, 1, 3, 5, -1, 2, 4][index % 8]
  const quantity = index % 4 === 0 ? 2 : 1
  const discount = index % 5 === 0 ? 1500 : 0
  const total = quantity * price - discount
  const deposit = [0, total * 0.3, total * 0.5, total][index % 4]
  const paymentStatus = deposit >= total ? 'Paid' : deposit > 0 ? 'Partial' : 'Unpaid'
  const createdOffset = -(index + 1)
  const assignedDepartments = DEPARTMENT_SEED[index]
  const completedDepartments = index === 0 ? ['LAMINATION'] : index === 6 ? ['LAMINATION'] : []
  const departmentProofs = index === 0 ? {
    LAMINATION: [demoProofImage('LAMINATION', 'Surface panels completed and checked', '#2f8358'), demoProofImage('LAMINATION', 'Final finish inspection', '#1b6743')],
  } : index === 6 ? {
    LAMINATION: [demoProofImage('LAMINATION', 'Cabinet components approved for next step', '#2f8358')],
  } : {}
  const currentDepartment = assignedDepartments[completedDepartments.length] || assignedDepartments[assignedDepartments.length - 1]
  const assignedTo = STAFF_SEED[index % 3].id
  const lineItems = [
    { quantity, unit: index % 2 ? 'PCS' : 'SET', item: service },
    ...(index % 3 === 0 ? [{ quantity: 1, unit: 'LOT', item: 'Installation and finishing' }] : []),
  ]

  return {
    id: `ord-${1001 + index}`,
    number: `JO-${new Date().getFullYear()}-${String(index + 1).padStart(4, '0')}`,
    customerId: customer.id,
    customerName: customer.name,
    service,
    type,
    description: `${service} made to order. Confirm measurements and material finish before production.`,
    quantity,
    unit: lineItems[0].unit,
    lineItems,
    price,
    discount,
    total,
    priority: index % 9 === 2 ? 'Urgent' : index % 3 === 0 ? 'Low' : 'Normal',
    dueDate: dateOffset(dueOffset),
    dueTime: '16:00',
    assignedTo,
    assignedDepartments,
    currentDepartment,
    completedDepartments,
    departmentProofs,
    status,
    paymentStatus,
    deposit,
    paymentMethod: deposit ? ['Bank transfer', 'Cash', 'GCash'][index % 3] : '',
    createdAt: dateOffset(createdOffset),
    completedAt: status === 'Completed' && index % 2 === 0 ? today : status === 'Completed' ? dateOffset(-2) : '',
    files: index % 4 === 0 ? [`${service.toLowerCase().replaceAll(' ', '-')}-reference.jpg`] : [],
    notes: [],
    paymentHistory: deposit ? [{ amount: deposit, method: ['Bank transfer', 'Cash', 'GCash'][index % 3], date: dateOffset(createdOffset), note: 'Initial deposit' }] : [],
    history: [{ status, user: 'Maria Santos', date: dateOffset(createdOffset), note: 'Order created' }],
    materialPov: {
      description: `Sample production notes for ${service}: confirm dimensions, material selection, and finish before fabrication.`,
      documents: index % 2 === 0 ? ['BOM', 'Drawing'] : ['Cutting list', 'Work program'],
      documentDetails: {},
    },
    ...(status === 'Cancelled' ? { cancelReason: 'Client requested to postpone the project.' } : {}),
  }
})

export function loadWorkspace() {
  const stored = localStorage.getItem(STORAGE_KEY)
  if (stored) {
    const workspace = JSON.parse(stored)
    return {
      orders: [],
      customers: CUSTOMERS_SEED,
      staff: STAFF_SEED,
      settings: { orderPrefix: 'JO', reminderDays: 2, businessName: 'Simbulan Industries' },
      activity: [],
      ...workspace,
      settings: { orderPrefix: 'JO', reminderDays: 2, businessName: 'Simbulan Industries', ...workspace.settings },
    }
  }

  const workspace = {
    orders: ORDERS_SEED,
    customers: CUSTOMERS_SEED,
    staff: STAFF_SEED,
    settings: { orderPrefix: 'JO', reminderDays: 2, businessName: 'Simbulan Industries' },
    activity: [
      { id: 'act-1', message: 'JO-2026-0012 marked In Progress by Maria Santos', date: today },
      { id: 'act-2', message: 'New order received from Northstar Hotel', date: dateOffset(-1) },
      { id: 'act-3', message: 'Deposit recorded for JO-2026-0008', date: dateOffset(-1) },
      { id: 'act-4', message: 'JO-2026-0006 completed by Rica Mendoza', date: dateOffset(-2) },
    ],
  }
  const legacyOrders = JSON.parse(localStorage.getItem('simbulan.orders.v1') || '[]')
  if (legacyOrders.length) {
    const customers = [...CUSTOMERS_SEED]
    const migratedOrders = legacyOrders.map((legacy, index) => {
      let customer = customers.find((entry) => entry.name === (legacy.client || 'Previous customer'))
      if (!customer) {
        customer = { id: `legacy-customer-${index}`, name: legacy.client || 'Previous customer', phone: '', email: '', address: '' }
        customers.push(customer)
      }
      const oldStatuses = { Draft: 'New', Issued: 'Confirmed', 'In Production': 'In Progress', Finished: 'Completed', Delivered: 'Completed' }
      const status = oldStatuses[legacy.status] || 'New'
      const total = Number(legacy.total) || 0
      return {
        ...blankLegacyOrder(legacy, index, customer, status, total),
        isDraft: legacy.status === 'Draft',
      }
    })
    workspace.customers = customers
    workspace.orders = [...migratedOrders, ...workspace.orders]
    workspace.activity.unshift({ id: 'legacy-migration', message: `${migratedOrders.length} existing job orders were imported`, date: today })
  }
  saveWorkspace(workspace)
  return workspace
}

function blankLegacyOrder(legacy, index, customer, status, total) {
  return {
    id: `legacy-${legacy.id || index}`,
    number: legacy.jo || `JO-${new Date().getFullYear()}-${String(index + 1).padStart(4, '0')}`,
    customerId: customer.id,
    customerName: customer.name,
    service: legacy.project || 'Previous job order',
    type: 'Custom Furniture',
    description: legacy.remarks || '',
    quantity: 1,
    price: total,
    discount: 0,
    total,
    priority: 'Normal',
    dueDate: legacy.delivery || today,
    dueTime: '16:00',
    assignedTo: '',
    status,
    paymentStatus: 'Unpaid',
    deposit: 0,
    paymentMethod: '',
    createdAt: legacy.prepared || today,
    completedAt: status === 'Completed' ? legacy.finished || today : '',
    files: [],
    notes: [],
    paymentHistory: [],
    history: [{ status, user: 'System', date: legacy.prepared || today, note: 'Imported from previous job order records' }],
  }
}

export function saveWorkspace(workspace) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(workspace))
}

export function formatMoney(value) {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0)
}

export function formatDate(value, options = { month: 'short', day: 'numeric' }) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-PH', options).format(new Date(`${value}T00:00:00`))
}

export function isOverdue(order) {
  return Boolean(order.dueDate) && !order.isDraft && !['Completed', 'Cancelled'].includes(order.status) && order.dueDate < todayISO()
}

export function nextOrderNumber(orders, prefix = 'JO') {
  const year = new Date().getFullYear()
  const latest = orders.reduce((max, order) => {
    const match = order.number?.match(/(\d{4})$/)
    return match ? Math.max(max, Number(match[1])) : max
  }, 0)
  return `${prefix.toUpperCase()}-${year}-${String(latest + 1).padStart(4, '0')}`
}

export function todayISO() {
  return dateOffset(0)
}

export function dateAfterDays(days) {
  return dateOffset(Number(days) || 0)
}
