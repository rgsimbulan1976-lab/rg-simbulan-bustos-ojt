import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateDiscountAmount, calculateOrderPricing } from './orderPricing.js'

test('percentage discounts are calculated from the item subtotal to whole pesos', () => {
  assert.equal(calculateDiscountAmount(1250, 10), 125)
  assert.equal(calculateDiscountAmount(1250, 30), 375)
  assert.equal(calculateDiscountAmount(100.05, 10), 10)
  assert.equal(calculateDiscountAmount(1250, 0), 0)
})

test('an unchanged legacy fixed discount amount is preserved', () => {
  assert.equal(calculateDiscountAmount(1250, '', 75), 75)
})

test('gross total adds 12 percent VAT after the discount and rounds to whole pesos', () => {
  assert.deepEqual(calculateOrderPricing(1000, 10), {
    itemSubtotal: 1000,
    discountAmount: 100,
    taxableSubtotal: 900,
    vatRate: 12,
    vatAmount: 108,
    grossTotal: 1008,
  })
  assert.deepEqual(calculateOrderPricing(113166, 0), {
    itemSubtotal: 113166,
    discountAmount: 0,
    taxableSubtotal: 113166,
    vatRate: 12,
    vatAmount: 13580,
    grossTotal: 126746,
  })
})
