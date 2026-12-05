import { z } from 'zod'

export const linkedSessionTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('issue'), taskId: z.string().min(1).max(512) }),
  z.object({ kind: z.literal('pull-request'), url: z.string().max(2048) }),
])
export type LinkedSessionTarget = z.infer<typeof linkedSessionTargetSchema>

export interface LinkedSession {
  sessionId: string
  projectPath: string
  title: string
  archivedAt: number | null
  settled: boolean
}
