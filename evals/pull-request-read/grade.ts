import { z } from 'zod'
import type { Case } from './cases'

export const inputSchema = z.looseObject({ include: z.array(z.string()).optional(), cursor: z.string().optional() })
export const callSchema = z.object({
  name: z.string(),
  input: inputSchema,
  resultCharacters: z.number(),
})
export type Call = z.infer<typeof callSchema>

export function grade(item: Case, calls: Call[], answer: string): string[] {
  const problems: string[] = []
  const sections = new Set(calls.flatMap(({ input }) => input.include ?? []))
  if (!calls.length) problems.push('Did not read the pull request')
  if (item.expect === 'files' && !sections.has('files')) problems.push('Did not read the file summary')
  if (item.expect === 'files' && item.host === 'whole' && sections.has('diff')) problems.push('Read the patch for a question about files')
  if (item.expect === 'diff' && !sections.has('diff')) problems.push('Did not read the patch')
  if (item.expect === 'neither' && (sections.has('files') || sections.has('diff'))) problems.push('Read changes that the question does not need')
  if (item.evidence.some((pattern) => !pattern.test(answer))) problems.push('Answer lacks expected evidence')
  if (item.avoid?.test(answer)) problems.push('Stated a count or a binary file that the code host did not report')
  return problems
}

export interface Score {
  case: string
  model: string
  problems: string[]
  resultCharacters?: number
  error?: string
}

export function verdict(rows: Score[]) {
  if (!rows.length) return '—'
  if (rows.some((row) => row.error !== undefined)) return 'incomplete'
  return rows.filter((row) => row.problems.length > 0).length * 2 >= rows.length ? 'fail' : 'pass'
}
