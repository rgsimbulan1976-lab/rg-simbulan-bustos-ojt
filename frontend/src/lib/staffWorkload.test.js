import test from 'node:test'
import assert from 'node:assert/strict'
import { countOpenDepartmentJobs } from './staffWorkload.js'

test('counts distinct open department jobs and ignores other departments and completed work', () => {
  const count = countOpenDepartmentJobs([
    { department_id: 'lamination', order_id: 'job-1', status: 'Pending' },
    { department_id: 'lamination', order_id: 'job-1', status: 'In Progress' },
    { department_id: 'lamination', order_id: 'job-2', status: 'Needs Redo' },
    { department_id: 'assembly', order_id: 'job-3', status: 'Pending' },
    { department_id: 'lamination', order_id: 'job-4', status: 'Completed' },
  ], ['lamination'])

  assert.equal(count, 2)
})
