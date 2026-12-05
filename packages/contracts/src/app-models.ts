import { z } from 'zod'
import { appCallerSchema, appJsonSchemaSchema, appRequestSchema, declaredNameSchema, type AppCaller } from './apps'




const jsonSchema = z.json()
type Json = z.infer<typeof jsonSchema>

export const APP_MODEL_CALL_STATES = ['queued', 'running', 'done', 'failed', 'cancelled'] as const
export type AppModelCallState = (typeof APP_MODEL_CALL_STATES)[number]

export const APP_MODEL_EFFORTS = ['low', 'medium', 'high'] as const
export type AppModelEffort = (typeof APP_MODEL_EFFORTS)[number]

export const APP_MODEL_PROMPT_MAX_CHARS = 100_000
export const APP_MODEL_INPUT_MAX_BYTES = 256 * 1024
export const APP_MODEL_TEXT_MAX_CHARS = 64 * 1024
export const APP_MODEL_MAX_TOOLS = 20
export const APP_MODEL_DEFAULT_TIMEOUT_SECONDS = 300
export const APP_MODEL_MAX_TIMEOUT_SECONDS = 900

export const appModelRequestSchema = z.object({
  setting: declaredNameSchema,
  prompt: z.string().min(1).max(APP_MODEL_PROMPT_MAX_CHARS),
  input: z.json().optional(),
  tools: z.array(declaredNameSchema).max(APP_MODEL_MAX_TOOLS).default([]),
  output: appJsonSchemaSchema.optional(),
  effort: z.string().transform((effort) => effort.toLowerCase()).pipe(z.enum(APP_MODEL_EFFORTS)).default('low'),
  timeoutSeconds: z.number().default(APP_MODEL_DEFAULT_TIMEOUT_SECONDS)
    .transform((seconds) => Math.min(Math.max(Math.round(seconds), 10), APP_MODEL_MAX_TIMEOUT_SECONDS)),
})
export type AppModelRequest = z.infer<typeof appModelRequestSchema>

export const appModelStepSchema = z.object({
  tool: z.string(),
  state: z.enum(['running', 'done', 'failed']),
  startedAt: z.number(),
  endedAt: z.number().nullable(),
  error: z.string().nullable(),
})
export type AppModelStep = z.infer<typeof appModelStepSchema>

export const appModelUsageSchema = z.object({
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  costUsd: z.number().optional(),
})
export type AppModelUsage = z.infer<typeof appModelUsageSchema>

export const appModelCallRecordSchema = z.object({
  id: z.string(),
  appId: z.string(),
  setting: z.string(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  effort: z.enum(APP_MODEL_EFFORTS),
  status: z.enum(APP_MODEL_CALL_STATES),
  prompt: z.string(),
  tools: z.array(z.string()),
  text: z.string(),
  steps: z.array(appModelStepSchema),
  result: jsonSchema.nullable(),
  error: z.string().nullable(),
  usage: appModelUsageSchema.nullable(),
  caller: appCallerSchema,
  createdAt: z.number(),
  startedAt: z.number().nullable(),
  endedAt: z.number().nullable(),
})
export type AppModelCallRecord = z.infer<typeof appModelCallRecordSchema>

export interface AppModelCallView {
  id: string
  setting: string
  provider: string | null
  model: string | null
  effort: AppModelEffort
  status: AppModelCallState
  prompt: string
  tools: string[]
  text: string
  textFrom: number
  textLength: number
  steps: AppModelStep[]
  result: Json | null
  error: string | null
  usage: AppModelUsage | null
  caller: AppCaller
  createdAt: number
  startedAt: number | null
  endedAt: number | null
}

export function isFinishedModelCall(status: AppModelCallState): boolean {
  return status === 'done' || status === 'failed' || status === 'cancelled'
}


export const appModelCallsRequestSchema = appRequestSchema.extend({
  status: z.enum(APP_MODEL_CALL_STATES).optional(),
  limit: z.number().int().min(1).max(500).optional(),
})
export type AppModelCallsRequest = z.infer<typeof appModelCallsRequestSchema>

export const appModelCallRequestSchema = appRequestSchema.extend({ callId: z.string().min(1) })
export type AppModelCallRequest = z.infer<typeof appModelCallRequestSchema>

export const appModelCallArgumentsSchema = z.object({ id: z.string().min(1), textFrom: z.number().int().min(0).default(0) })
