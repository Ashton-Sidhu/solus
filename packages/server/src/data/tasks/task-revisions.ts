import { randomBytes } from 'node:crypto'


const KEPT_IDS = 4096
const bootId = randomBytes(8).toString('hex')
let changeNumber = 0
let oldestResumable = 0
let lastUnnamedChange = 0
const taskChanges = new Map<string, number>()
const sessionChanges = new Map<string, number>()

function remember(changes: Map<string, number>, id: string): void {
  changes.delete(id)
  changes.set(id, ++changeNumber)
  if (changes.size <= KEPT_IDS) return
  const oldest = changes.entries().next()
  if (oldest.done) return
  const [droppedId, droppedAt] = oldest.value
  changes.delete(droppedId)
  oldestResumable = Math.max(oldestResumable, droppedAt)
}

export function recordTaskChange(taskId?: string): void {
  if (taskId) remember(taskChanges, taskId)
  else lastUnnamedChange = ++changeNumber
}

export function recordSessionChange(sessionId: string): void {
  remember(sessionChanges, sessionId)
}

export function taskListRevision(readerKey: string): string {
  return `${bootId}.${changeNumber}.${readerKey}`
}

export interface TaskListChanges {
  taskIds: string[]
  sessionIds: string[]
}

export function taskListChangesSince(revision: string, readerKey: string): TaskListChanges | null {
  const [revisionBootId, number, revisionReaderKey, extra] = revision.split('.')
  if (extra !== undefined || revisionBootId !== bootId || revisionReaderKey !== readerKey) return null
  const since = Number(number)
  if (!Number.isInteger(since) || since > changeNumber || since < oldestResumable || since < lastUnnamedChange) return null
  const after = (changes: Map<string, number>) => [...changes].filter(([, changedAt]) => changedAt > since).map(([id]) => id)
  return { taskIds: after(taskChanges), sessionIds: after(sessionChanges) }
}
