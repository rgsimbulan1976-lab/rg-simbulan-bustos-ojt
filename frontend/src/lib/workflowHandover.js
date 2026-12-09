export function classifyHandoverStep(status) {
  if (['Pending', 'In Progress', 'Needs Redo'].includes(status)) return 'transfer'
  if (['Completed', 'Done'].includes(status)) return 'exclude'
  return 'exclude'
}

export function classifyHandoverSteps(steps = []) {
  return {
    transferable: steps.filter((step) => classifyHandoverStep(step.status) === 'transfer'),
    completedExcluded: steps.filter((step) => classifyHandoverStep(step.status) === 'exclude'),
  }
}
