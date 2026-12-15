import { useId, useState } from 'react'
import { dateKey, money, statusKey, useDashboardKpis, useDeposits, useOrdersOverTime, useStatusBreakdown } from './dashboardData'
import './dashboardAnalytics.css'

export function EmptyState({ children = 'No records for this period.' }) {
  return <div className="da-empty" role="status">{children}</div>
}
export function Skeleton() {
  return <div className="da-skeleton" role="status" aria-label="Loading dashboard data"><span /><span /><span /></div>
}
export function StatusBadge({ status, label = status }) {
  return <span className={`da-status da-status--${statusKey(status)}`}>{label}</span>
}
function MetricIcon({ name }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">{name === 'warning' ? <><path d="m12 3 10 18H2Z" /><path d="M12 9v5m0 3v1" /></> : name === 'money' ? <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="12" cy="12" r="3" /></> : name === 'approval' ? <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="m8 12 3 3 5-6" /></> : <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" /></>}</svg>
}
export function KpiCard({ metric, loading, error }) {
  const max = Math.max(1, ...metric.points)
  return <article className={`da-kpi ${metric.warning ? 'da-kpi--warning' : ''}`}>
    <span className={`da-kpi__icon da-kpi__icon--${metric.icon}`}><MetricIcon name={metric.icon} /></span>
    <div className="da-kpi__body"><h3>{metric.label}</h3>{loading ? <Skeleton /> : error ? <EmptyState>Unable to load this metric.</EmptyState> : <><strong>{metric.value}</strong><p>{metric.note}</p><small>{metric.trend}</small></>}</div>
    {!loading && !error && metric.points.length > 1 && <svg className="da-spark" viewBox="0 0 100 32" role="img" aria-label={metric.sparkLabel}><title>{metric.sparkLabel}</title><polyline points={metric.points.map((n, i) => `${2 + i * 96 / (metric.points.length - 1)},${29 - n / max * 25}`).join(' ')} /></svg>}
  </article>
}
export function DashboardKpis({ orders, role = 'secretary', loading = false, error = '' }) {
  const metrics = useDashboardKpis(orders, role, dateKey(new Date()))
  return <section className="da-kpis" aria-label="Dashboard overview">{metrics.map((metric) => <KpiCard key={metric.label} metric={metric} loading={loading} error={error} />)}</section>
}
export function ChartCard({ eyebrow, title, controls, loading, error, children }) {
  return <section className="da-card" aria-label={title}><header className="da-card__header"><div><p className="da-eyebrow">{eyebrow}</p><h2>{title}</h2></div>{controls}</header>{loading ? <Skeleton /> : error ? <EmptyState>Unable to load chart data. {error}</EmptyState> : children}</section>
}
function ChartTooltip({ text }) {
  return <div className="da-tooltip" aria-live="polite">{text || 'Hover or focus a point to see details'}</div>
}
function LineChart({ rows }) {
  const [tooltip, setTooltip] = useState('')
  const id = useId()
  const max = Math.max(2, Math.ceil(Math.max(...rows.map((row) => row.value)) / 2) * 2)
  const points = rows.map((row, i) => ({ ...row, x: 40 + i * 310 / Math.max(1, rows.length - 1), y: 176 - row.value / max * 136 }))
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  const labelIndexes = new Set(Array.from({ length: rows.length === 7 ? 7 : 5 }, (_, index) => Math.round(index * (rows.length - 1) / (rows.length === 7 ? 6 : 4))))
  if (!total) return <EmptyState>No orders created in this period.</EmptyState>
  return <><div className="da-chart-meta"><span>Orders created</span><b>{total} total</b></div><svg className="da-plot" viewBox="0 0 390 210" role="group" aria-label="Orders created by date">
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--green)" stopOpacity=".2" /><stop offset="100%" stopColor="var(--green)" stopOpacity=".02" /></linearGradient></defs>
    {[0, .5, 1].map((ratio) => <g key={ratio}><line className="da-grid" x1="40" x2="350" y1={176 - ratio * 136} y2={176 - ratio * 136} /><text x="31" y={180 - ratio * 136} textAnchor="end">{max * ratio}</text></g>)}
    <path d={`M40 176 L${points.map((p) => `${p.x} ${p.y}`).join(' L')} L350 176 Z`} fill={`url(#${id})`} />
    <polyline className="da-line" points={points.map((p) => `${p.x},${p.y}`).join(' ')} />
    {points.map((point, i) => { const detail = `${point.date}: ${point.value} orders`; return <g key={point.date}><circle className="da-point" cx={point.x} cy={point.y} r={rows.length > 7 ? 2 : 4} /><circle className="da-hit" tabIndex="0" role="img" aria-label={detail} cx={point.x} cy={point.y} r="7" onMouseEnter={() => setTooltip(detail)} onFocus={() => setTooltip(detail)} onBlur={() => setTooltip('')} onMouseLeave={() => setTooltip('')}><title>{detail}</title></circle>{labelIndexes.has(i) && <text x={point.x} y="199" textAnchor="middle">{point.label}</text>}</g> })}
  </svg><ChartTooltip text={tooltip} /></>
}
function DonutChart({ rows, onStatus }) {
  const [tooltip, setTooltip] = useState('')
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  let offset = 0
  if (!total) return <EmptyState>No job orders yet.</EmptyState>
  return <><div className="da-breakdown"><svg className="da-donut" viewBox="0 0 140 140" role="group" aria-label={`${total} orders by status`}><circle className="da-donut__track" cx="70" cy="70" r="49" />{rows.filter((row) => row.value).map((row) => {
    const length = row.value / total * 100
    const start = offset; offset += length
    const statusLabel = row.status === 'Completed' ? 'Served' : row.status
    const detail = `${statusLabel}: ${row.value} (${length.toFixed(1)}%)`
    return <circle key={row.status} className={`da-donut__segment da-status--${statusKey(row.status)}`} cx="70" cy="70" r="49" pathLength="100" strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={-start} transform="rotate(-90 70 70)" tabIndex="0" role="button" aria-label={`${detail}. View orders`} onClick={() => onStatus(row.status)} onKeyDown={(event) => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); onStatus(row.status) } }} onFocus={() => setTooltip(detail)} onMouseEnter={() => setTooltip(detail)} onBlur={() => setTooltip('')} onMouseLeave={() => setTooltip('')}><title>{detail}</title></circle>
  })}<text className="da-donut__total" x="70" y="68" textAnchor="middle">{total}</text><text x="70" y="84" textAnchor="middle">orders</text></svg><div className="da-legend">{rows.map((row) => { const statusLabel = row.status === 'Completed' ? 'Served' : row.status; return <button type="button" key={row.status} className={`da-status--${statusKey(row.status)} ${row.value ? '' : 'da-legend__zero'}`} onClick={() => onStatus(row.status)} title={`${total ? (row.value / total * 100).toFixed(1) : 0}%`}><i /><span>{statusLabel}</span><b>{row.value}</b></button> })}</div></div><ChartTooltip text={tooltip || 'Select a status to view matching orders'} /></>
}
function DepositChart({ rows }) {
  const [tooltip, setTooltip] = useState('')
  const max = Math.max(1, ...rows.map((row) => row.value))
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  if (!total) return <EmptyState>No dated payment records in this period.</EmptyState>
  return <><div className="da-chart-meta"><span>By payment date</span><b>{money(total)}</b></div><svg className="da-plot" viewBox="0 0 390 210" role="group" aria-label="Collections by payment month">
    {[0, .5, 1].map((ratio) => <g key={ratio}><line className="da-grid" x1="65" x2="375" y1={176 - ratio * 136} y2={176 - ratio * 136} /><text x="57" y={180 - ratio * 136} textAnchor="end">{new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', notation: 'compact', maximumFractionDigits: 1 }).format(max * ratio)}</text></g>)}
    {rows.map((row, i) => { const x = 65 + (i + .5) * 310 / rows.length; const height = row.value / max * 136; const detail = `${row.date}: ${money(row.value)} · ${row.count} payments`; return <g key={row.date} tabIndex="0" role="img" aria-label={detail} onMouseEnter={() => setTooltip(detail)} onFocus={() => setTooltip(detail)} onBlur={() => setTooltip('')} onMouseLeave={() => setTooltip('')}><title>{detail}</title><rect className={`da-bar ${row.current ? 'da-bar--current' : ''}`} x={x - 12} y={176 - height} width="24" height={Math.max(height, 1)} rx="4" />{row.value > 0 && <text x={x} y={168 - height} textAnchor="middle">{money(row.value)}</text>}<text x={x} y="199" textAnchor="middle">{row.label}</text></g> })}
  </svg><ChartTooltip text={tooltip} /></>
}
export default function DashboardAnalytics({ orders, onStatus, loading = false, error = '' }) {
  const [range, setRange] = useState(7)
  const [months, setMonths] = useState(6)
  const today = dateKey(new Date())
  const days = useOrdersOverTime(orders, range, today)
  const statuses = useStatusBreakdown(orders)
  const deposits = useDeposits(orders, months, today)
  return <section className="da-analytics" aria-label="Performance analytics"><header className="da-heading"><div><p className="da-eyebrow">PERFORMANCE</p><h2>Analytics</h2></div><span>Orders and collections over time</span></header><div className="da-charts">
    <ChartCard eyebrow="ACTIVITY" title="Orders over time" loading={loading} error={error} controls={<div className="da-ranges" role="group" aria-label="Orders chart date range">{[7, 30, 90].map((days) => <button key={days} type="button" aria-pressed={range === days} onClick={() => setRange(days)}>{days}d</button>)}</div>}><LineChart rows={days} /></ChartCard>
    <ChartCard eyebrow="BREAKDOWN" title="Orders by status" loading={loading} error={error}><DonutChart rows={statuses} onStatus={onStatus} /></ChartCard>
    <ChartCard eyebrow="COLLECTIONS" title="Deposits collected" loading={loading} error={error} controls={<select className="da-select" aria-label="Collections range by payment date" value={months} onChange={(event) => setMonths(Number(event.target.value))}><option value="3">Payment date · 3 months</option><option value="6">Payment date · 6 months</option></select>}><DepositChart rows={deposits} /></ChartCard>
  </div></section>
}
