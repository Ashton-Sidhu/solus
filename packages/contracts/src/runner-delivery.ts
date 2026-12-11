import { z } from 'zod'

export const RUNNER_DELIVER_PATH = '/runner/deliver'
export const RUNNER_BATCH_LIMIT = 100
export const RUNNER_REQUEST_INVALID = 'invalid_request'

export function unknownKindError(kind: string): string {
  return `unknown_kind:${kind}`
}

const seqSchema = z.number().int().positive()

export const runnerDeliverItemSchema = z.object({ seq: seqSchema, kind: z.string().min(1).max(64), payload: z.unknown() })
export type RunnerDeliverItem = z.infer<typeof runnerDeliverItemSchema>

export const runnerDeliverRequestSchema = z.object({
  hostId: z.string().min(1),
  items: z.array(runnerDeliverItemSchema).max(RUNNER_BATCH_LIMIT),
})
export type RunnerDeliverRequest = z.infer<typeof runnerDeliverRequestSchema>

export const runnerDeliverResponseSchema = z.object({
  lastSeq: z.number().int().nonnegative(),
  failed: z.array(z.object({ seq: seqSchema, error: z.string() })),
})
export type RunnerDeliverResponse = z.infer<typeof runnerDeliverResponseSchema>

export const runnerDeliverRefusalSchema = z.object({ error: z.string() })
export type RunnerDeliverRefusal = z.infer<typeof runnerDeliverRefusalSchema>
