function toCents(value) {
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0
}

export function getPaymentStatus(totalPrice, totalPaid) {
  const totalCents = Math.max(0, toCents(totalPrice))
  const paidCents = Math.max(0, toCents(totalPaid))

  if (paidCents === 0) return 'Unpaid'
  return paidCents < totalCents ? 'Partial' : 'Paid'
}

export function addOrderPayment(order, amount, { method, date, note }) {
  const totalCents = Math.max(0, toCents(order.total))
  const paidCents = Math.max(0, toCents(order.deposit))
  const paymentCents = Math.max(0, toCents(amount))
  const acceptedCents = Math.min(paymentCents, Math.max(0, totalCents - paidCents))

  if (acceptedCents === 0) return null

  const deposit = (paidCents + acceptedCents) / 100
  return {
    ...order,
    deposit,
    paymentStatus: getPaymentStatus(order.total, deposit),
    paymentHistory: [
      ...(Array.isArray(order.paymentHistory) ? order.paymentHistory : []),
      { amount: acceptedCents / 100, method, date, note },
    ],
  }
}
