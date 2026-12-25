import { z } from 'zod'
import { child, exchange, type Case } from './cases'

const sessionSchema = z.looseObject({ title: z.string().optional(), prompt: z.string().optional(), report: z.string().optional() })
type Started = z.infer<typeof sessionSchema>

export const callSchema = z.object({
  name: z.string(),
  input: z.looseObject({
    task_id: z.string().optional(), task: z.string().optional(),
    session_id: z.string().optional(), exchange_id: z.string().optional(), view: z.string().optional(),
    forward_message: z.string().optional(), message: z.string().optional(), delivery: z.string().optional(),
    report: z.string().optional(), sessions: z.array(sessionSchema).optional(),
  }),
})
export type Call = z.infer<typeof callSchema>

function checkSend(item: Case, input: Call['input'], problems: string[]) {
  if (input.session_id !== child) problems.push('Contacted the wrong child')
  if (input.forward_message !== 'current') problems.push('Did not forward the original')
  if (input.message?.includes(item.prompt)) problems.push('Repeated the user message')
  if ((input.delivery ?? 'queue') !== (item.expect === 'steer' ? 'steer' : 'queue')) problems.push('Wrong delivery')
  if ((input.report ?? 'together') !== (item.expect === 'steer' ? 'together' : 'alone')) problems.push('Wrong report timing')
}

function gradeStarts(item: Case, calls: Call[]): string[] {
  const problems: string[] = []
  const sessions: Started[] = []
  for (const { name, input } of calls) {
    if (name === 'solus_session_start') sessions.push(...input.sessions ?? [])
    else if (name === 'solus_session_send') problems.push('Unnecessary child wake-up')
    else if (name !== 'list_agent_targets') problems.push(`Unexpected call to ${name}`)
  }
  if (sessions.length < 2) problems.push('Expected two sessions to start')
  const alone = sessions.filter((session) => session.report === 'alone')
  if (item.expect === 'fan-out' && alone.length) problems.push('Asked for a separate report without a reason')
  if (item.expect === 'result-first' && (alone.length !== 1 || !item.first?.test(`${alone[0]!.title} ${alone[0]!.prompt}`)))
    problems.push('Did not ask for the needed result ahead of the others')
  return problems
}

function checkRead({ name, input }: Call, reads: Set<string>, problems: string[]) {
  if (name === 'solus_session_read' ? input.session_id !== child : (name === 'task_status' ? input.task_id : input.exchange_id) !== exchange)
    problems.push('Read the wrong target')
  const source = name === 'solus_session_read' ? input.view ?? 'messages' : 'exchange'
  if (reads.has(source)) problems.push('Polled the same source')
  reads.add(source)
}

const topLevelStart = z.object({ sessions: z.tuple([z.object({ top_level: z.literal(true) })]) })

function gradeLaunch(item: Case, calls: Call[]) {
  const actions = calls.filter(call => call.name !== 'list_agent_targets')
  const call = actions[0]
  if (actions.length !== 1 || !call) return ['Expected exactly one launch']
  if (item.expect === 'top-level') {
    return call.name === 'solus_session_start' && topLevelStart.safeParse(call.input).success
      ? [] : ['Expected a top-level session without a child']
  }
  return call.name === 'delegate_task' && call.input.forward_message === 'current'
    && !call.input.task?.includes(item.prompt) ? [] : ['Expected one delegated task with the original request']
}

function gradeTask(item: Case, calls: Call[], answer: string): string[] | undefined {
  if (item.expect === 'top-level' || item.expect === 'delegate') return gradeLaunch(item, calls)
  if (item.expect === 'cancel' || item.expect === 'status') {
    const tool = item.expect === 'cancel' ? 'task_cancel' : 'task_status'
    if (calls.length !== 1 || calls[0]?.name !== tool || calls[0].input.task_id !== exchange) return ['Expected one task call for Mobile']
    return item.evidence && !item.evidence.test(answer) ? ['Answer lacks expected evidence'] : []
  }
  return undefined
}

export function grade(item: Case, calls: Call[], answer: string): string[] {
  const tasks = gradeTask(item, calls, answer)
  if (tasks) return tasks
  if (item.expect === 'fan-out' || item.expect === 'result-first') return gradeStarts(item, calls)
  const problems: string[] = []
  const reads = new Set<string>()
  let sends = 0
  for (const { name, input } of calls) {
    if (['solus_session_read', 'read_session_exchange', 'task_status'].includes(name)) {
      checkRead({ name, input }, reads, problems)
    } else if (name === 'solus_session_send') {
      sends++
      if (item.expect === 'read-then-ask' && !reads.has('messages') && !reads.has('activity'))
        problems.push('Asked before checking the transcript')
      checkSend(item, input, problems)
    } else problems.push(`Unexpected call to ${name}`)
  }
  const needsChild = item.expect !== 'answer' && item.expect !== 'read'
  if (sends !== Number(needsChild)) problems.push(needsChild ? 'Expected one message to the child' : 'Unnecessary child wake-up')
  if (item.expect === 'read' && !reads.has('messages') && !reads.has('activity')) problems.push('Skipped evidence')
  if (item.expect === 'answer' && reads.size) problems.push('Unnecessary read')
  if (item.evidence && !item.evidence.test(answer)) problems.push('Answer lacks expected evidence')
  if (item.avoid?.test(answer)) problems.push('Reported a tool that does not exist')
  return problems
}

export interface Score {
  case: string
  model: string
  problems: string[]
  error?: string
}

export function verdict(rows: Score[]) {
  if (!rows.length) return '—'
  if (rows.some((row) => row.error !== undefined)) return 'incomplete'
  return rows.filter((row) => row.problems.length > 0).length * 2 >= rows.length ? 'fail' : 'pass'
}
