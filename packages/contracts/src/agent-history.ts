import { z } from 'zod'

export const agentHistoryProjectSchema = z.object({
  path: z.string().min(1),
  name: z.string(),
  sources: z.array(z.enum(['claude-code', 'codex'])),
  threadCount: z.number().int().nonnegative(),
  lastUsedAt: z.number().int(),
  exists: z.boolean(),
  isProject: z.boolean(),
})
export type AgentHistoryProject = z.infer<typeof agentHistoryProjectSchema>
