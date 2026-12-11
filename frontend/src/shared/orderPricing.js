function toWholePesos(value) {
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.round(amount) : 0
}

export function calculateDiscountAmount(subtotal, discountPercent, existingAmount = 0) {
  if (discountPercent === '') return Math.max(0, toWholePesos(existingAmount))

  const subtotalPesos = Math.max(0, toWholePesos(subtotal))
  const percent = Math.max(0, Number(discountPercent) || 0)
  return Math.round(subtotalPesos * percent / 100)
}

export function calculateOrderPricing(subtotal, discountPercent, existingDiscount = 0) {
  const itemSubtotal = Math.max(0, toWholePesos(subtotal))
  const discountAmount = Math.min(itemSubtotal, calculateDiscountAmount(itemSubtotal, discountPercent, existingDiscount))
  const taxableSubtotal = itemSubtotal - discountAmount
  const vatRate = 12
  const vatAmount = Math.round(taxableSubtotal * vatRate / 100)

  return {
    itemSubtotal,
    discountAmount,
    taxableSubtotal,
    vatRate,
    vatAmount,
    grossTotal: taxableSubtotal + vatAmount,
  }
}
