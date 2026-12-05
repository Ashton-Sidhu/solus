import { z } from 'zod'

export const taskReadOptionsSchema = z.discriminatedUnion('section', [
  z.object({ section: z.literal('details'), cached: z.literal(true).optional() }).strict(),
  z
    .object({
      section: z.literal('provider'),
      cursor: z.string().min(1).max(2048).optional(),
      timelineOnly: z.literal(true).optional()
    })
    .strict()
])
export type TaskReadOptions = z.infer<typeof taskReadOptionsSchema>
export type TaskDetailsRead = Extract<TaskReadOptions, { section: 'details' }>
export type TaskProviderRead = Extract<TaskReadOptions, { section: 'provider' }>
