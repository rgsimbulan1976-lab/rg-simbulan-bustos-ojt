import test from 'node:test'
import assert from 'node:assert/strict'
import { addOrderPayment, getPaymentStatus } from './paymentStatus.js'

test('payment status is Unpaid, Partial, or Paid from the accumulated amount', () => {
  assert.equal(getPaymentStatus(250, 0), 'Unpaid')
  assert.equal(getPaymentStatus(250, 125), 'Partial')
  assert.equal(getPaymentStatus(250, 250), 'Paid')
})

test('multiple payments accumulate without replacing existing transaction history', () => {
  const initialHistory = [{ amount: 25, method: 'Cash', date: '2026-01-01', note: 'Initial deposit' }]
  const firstPayment = addOrderPayment({
    total: 250,
    deposit: 25,
    paymentHistory: initialHistory,
  }, 100, { method: 'GCash', date: '2026-01-02', note: 'Payment recorded' })

  assert.equal(firstPayment.deposit, 125)
  assert.equal(firstPayment.paymentStatus, 'Partial')

  const secondPayment = addOrderPayment(firstPayment, 125, {
    method: 'Cash',
    date: '2026-01-03',
    note: 'Payment recorded',
  })

  assert.equal(secondPayment.deposit, 250)
  assert.equal(secondPayment.paymentStatus, 'Paid')
  assert.deepEqual(secondPayment.paymentHistory, [
    ...initialHistory,
    { amount: 100, method: 'GCash', date: '2026-01-02', note: 'Payment recorded' },
    { amount: 125, method: 'Cash', date: '2026-01-03', note: 'Payment recorded' },
  ])
})

test('payment calculations compare currency values to cents', () => {
  assert.equal(getPaymentStatus(100.1, 100.09), 'Partial')
  assert.equal(getPaymentStatus(100.1, 100.1), 'Paid')
})
