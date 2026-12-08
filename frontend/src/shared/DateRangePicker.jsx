import { useState } from 'react'

function dateKey(date) {
  return date.toISOString().slice(0, 10)
}

function monthLabel(month) {
  return month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

export default function DateRangePicker({ fromDate, toDate, onChange, formatDate }) {
  const initialMonth = fromDate ? new Date(`${fromDate}T12:00:00`) : new Date()
  const [month, setMonth] = useState(new Date(initialMonth.getFullYear(), initialMonth.getMonth(), 1))
  const startDay = new Date(month.getFullYear(), month.getMonth(), 1).getDay()
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const days = Array.from({ length: startDay + daysInMonth }, (_, index) => index < startDay ? null : index - startDay + 1)
  const selectDate = (day) => {
    const selectedDate = dateKey(new Date(month.getFullYear(), month.getMonth(), day, 12))
    if (!fromDate || toDate) onChange(selectedDate, '')
    else if (selectedDate < fromDate) onChange(selectedDate, fromDate)
    else onChange(fromDate, selectedDate)
  }
  const rangeLabel = fromDate && toDate
    ? `${formatDate(fromDate)} – ${formatDate(toDate)}`
    : fromDate ? `${formatDate(fromDate)} – Select end date` : 'Any due date'

  return <fieldset className="date-range-picker">
    <legend>Due date range</legend>
    <p className="date-range-value" aria-live="polite">{rangeLabel}</p>
    <div className="date-range-calendar" role="group" aria-label="Select due date range">
      <div className="date-range-calendar-header">
        <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
        <strong>{monthLabel(month)}</strong>
        <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
      </div>
      <div className="date-range-weekdays" aria-hidden="true">{['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}</div>
      <div className="date-range-days">
        {days.map((day, index) => {
          if (!day) return <span key={`blank-${index}`} />
          const value = dateKey(new Date(month.getFullYear(), month.getMonth(), day, 12))
          const selected = value === fromDate || value === toDate
          const inRange = fromDate && toDate && value > fromDate && value < toDate
          return <button type="button" key={value} className={`${selected ? 'is-selected' : ''} ${inRange ? 'is-in-range' : ''}`} aria-pressed={selected} onClick={() => selectDate(day)}>{day}</button>
        })}
      </div>
    </div>
  </fieldset>
}
