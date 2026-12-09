import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyHandoverStep, classifyHandoverSteps } from './workflowHandover.js'

test('handover transfers unfinished step statuses including Needs Redo', () => {
  assert.equal(classifyHandoverStep('Pending'), 'transfer')
  assert.equal(classifyHandoverStep('In Progress'), 'transfer')
  assert.equal(classifyHandoverStep('Needs Redo'), 'transfer')
})

test('handover excludes Completed and Done steps', () => {
  assert.equal(classifyHandoverStep('Completed'), 'exclude')
  assert.equal(classifyHandoverStep('Done'), 'exclude')
})

test('handover classification separates transferable and completed work', () => {
  const result = classifyHandoverSteps([
    { status: 'Pending' },
    { status: 'In Progress' },
    { status: 'Needs Redo' },
    { status: 'Completed' },
    { status: 'Done' },
  ])
  assert.equal(result.transferable.length, 3)
  assert.equal(result.completedExcluded.length, 2)
})
