import { z } from 'zod'
import { child, exchange, type Case } from './cases'

export const callSchema = z.object({
  name: z.string(),
  input: z.looseObject({
    session_id: z.string().optional(), exchange_id: z.string().optional(), view: z.string().optional(),
    forward_message: z.string().optional(), message: z.string().optional(), delivery: z.string().optional(),
  }),
})
export type Call = z.infer<typeof callSchema>

function checkSend(item: Case, input: Call['input'], problems: string[]) {
  if (input.session_id !== child) problems.push('Contacted the wrong child')
  if (input.forward_message !== 'current') problems.push('Did not forward the original')
  if (input.message?.includes(item.prompt)) problems.push('Repeated the user message')
  if ((input.delivery ?? 'queue') !== (item.expect === 'steer' ? 'steer' : 'queue')) problems.push('Wrong delivery')
}

function checkRead({ name, input }: Call, reads: Set<string>, problems: string[]) {
  if (name === 'solus_session_read' ? input.session_id !== child : input.exchange_id !== exchange)
    problems.push('Read the wrong target')
  const source = name === 'solus_session_read' ? input.view ?? 'messages' : 'exchange'
  if (reads.has(source)) problems.push('Polled the same source')
  reads.add(source)
}

export function grade(item: Case, calls: Call[], answer: string): string[] {
  const problems: string[] = []
  const reads = new Set<string>()
  let sends = 0
  for (const { name, input } of calls) {
    if (name === 'solus_session_read' || name === 'read_session_exchange') {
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
