import { z } from 'zod'

export const reasoningEffortSchema = z.enum(['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent', 'ultracode'])
export type ReasoningEffort = z.infer<typeof reasoningEffortSchema>
