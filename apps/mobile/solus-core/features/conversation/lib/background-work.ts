import { mFallback, msg } from 'gt-react-native'
import { formatSubagentDisplayTitle } from '../../../lib/client/state/subagentDisplay'
import { commandDisplayText } from '../../../lib/client/work-log/commandLabel'
import type { TranscriptModel } from './transcript-model'

type Resolve = typeof mFallback

export type SessionBackgroundTaskKind = 'subagent' | 'command' | 'monitor' | 'background_task'

export interface SessionBackgroundTask {
  readonly taskId: string
  readonly label: string
  readonly kind: SessionBackgroundTaskKind
  readonly awaited?: boolean
  readonly needsUserAction?: boolean
}

export interface SessionBackgroundWork {
  readonly title: string | null
  readonly waiting: boolean
  readonly items: readonly SessionBackgroundTask[]
}

const KINDS = {
  subagent: {
    order: 0,
    singular: msg('subagent'),
    count: msg('{count, plural, one {{count} subagent} other {{count} subagents}}'),
  },
  command: {
    order: 1,
    singular: msg('command'),
    count: msg('{count, plural, one {{count} command} other {{count} commands}}'),
  },
  monitor: {
    order: 2,
    singular: msg('monitor'),
    count: msg('{count, plural, one {{count} monitor} other {{count} monitors}}'),
  },
  background_task: {
    order: 3,
    singular: msg('background task'),
    count: msg('{count, plural, one {{count} background task} other {{count} background tasks}}'),
  },
} as const satisfies { [kind in SessionBackgroundTaskKind]: { order: number; singular: string; count: string } }

function taskKind(kind: string | undefined): SessionBackgroundTaskKind {
  return kind === 'command' || kind === 'monitor' || kind === 'subagent' ? kind : 'background_task'
}

function taskLabel(kind: SessionBackgroundTaskKind, description: string | undefined, resolve: Resolve): string {
  const text = description?.trim()
  const label = text === undefined ? undefined
    : kind === 'subagent' ? formatSubagentDisplayTitle(text).trim()
    : kind === 'command' || kind === 'monitor' ? commandDisplayText(text)
    : text
  return label === undefined || label.length === 0 ? resolve(KINDS[kind].singular) : label
}

function singleTitle(kind: SessionBackgroundTaskKind, waiting: boolean, resolve: Resolve): string {
  switch (kind) {
    case 'subagent':
      return waiting ? resolve(msg('Waiting on a subagent')) : resolve(msg('Running a subagent'))
    case 'command':
      return waiting ? resolve(msg('Waiting on a command')) : resolve(msg('Running a command'))
    case 'monitor':
      return waiting ? resolve(msg('Waiting on a monitor')) : resolve(msg('Running a monitor'))
    case 'background_task':
      return waiting ? resolve(msg('Waiting on a background task')) : resolve(msg('Running a background task'))
  }
}

function joinWithAnd(parts: readonly string[], resolve: Resolve): string {
  if (parts.length <= 1) return parts.join('')
  return resolve(msg('{items} and {last}', { items: parts.slice(0, -1).join(', '), last: parts.at(-1)! }))
}

export function sessionBackgroundWork(
  model: Pick<TranscriptModel, 'backgroundTasks' | 'backgroundWorkRunning' | 'status'>,
  resolve: Resolve = mFallback,
): SessionBackgroundWork | null {
  const tasks = model.backgroundTasks
  if (tasks.length === 0 && !model.backgroundWorkRunning) return null
  const awaited = model.status === 'background' && !tasks.some(task => task.needsUserAction)
  const items = (tasks.length ? tasks : [{ taskId: 'session-background', description: 'Background work' }])
    .map((task): SessionBackgroundTask => {
      const kind = taskKind('kind' in task ? task.kind : undefined)
      const needsUserAction = 'needsUserAction' in task && task.needsUserAction === true
      const label = needsUserAction ? task.description?.trim() || task.taskId : taskLabel(kind, task.description, resolve)
      return { taskId: task.taskId, kind, label, needsUserAction, ...((awaited || needsUserAction) && { awaited: true }) }
    })
    .sort((left, right) => Number(right.needsUserAction) - Number(left.needsUserAction) || KINDS[left.kind].order - KINDS[right.kind].order)
  const ordinary = items.filter(item => !item.needsUserAction)
  if (!ordinary.length) return { title: null, waiting: false, items }
  const waiting = ordinary.some((item) => item.awaited === true || item.kind === 'subagent' || item.kind === 'background_task')
  const [only] = ordinary
  if (ordinary.length === 1 && only !== undefined) {
    const named = only.label !== resolve(KINDS[only.kind].singular)
    const title = !named ? singleTitle(only.kind, waiting, resolve)
      : waiting ? resolve(msg('Waiting · {label}', { label: only.label }))
      : resolve(msg('Running · {label}', { label: only.label }))
    return { title, waiting, items }
  }
  const counts = new Map<SessionBackgroundTaskKind, number>()
  for (const item of ordinary) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1)
  const groups = joinWithAnd(Array.from(counts, ([kind, count]) => resolve(KINDS[kind].count, { count })), resolve)
  return {
    title: waiting ? resolve(msg('Waiting on {groups}', { groups })) : resolve(msg('Running {groups}', { groups })),
    waiting,
    items,
  }
}

export function sameBackgroundWork(left: SessionBackgroundWork | null, right: SessionBackgroundWork | null): boolean {
  if (left === null || right === null) return left === right
  return left.title === right.title && left.waiting === right.waiting && left.items.length === right.items.length
    && left.items.every((item, index) => {
      const other = right.items[index]!
      return item.taskId === other.taskId && item.label === other.label && item.kind === other.kind && item.awaited === other.awaited && item.needsUserAction === other.needsUserAction
    })
}
