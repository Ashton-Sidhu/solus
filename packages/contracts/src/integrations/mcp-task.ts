import { z } from 'zod'
import type { QuestionRequest } from '../types'


export const MCP_TASK_STATUSES = ['working', 'input_required', 'completed', 'failed', 'cancelled'] as const
export type McpTaskStatus = (typeof MCP_TASK_STATUSES)[number]

export type McpTaskProblem = 'unreachable' | 'needs-sign-in'

export interface McpTaskInput {
  key: string
  request: QuestionRequest
}

export interface McpTask {
  id: string
  sessionId: string
  integrationName: string
  tool: string
  status: McpTaskStatus
  statusMessage?: string
  createdAt: number
  updatedAt: number
  input?: McpTaskInput[]
  cancelling?: true
  problem?: McpTaskProblem
}

export function mcpTaskIsLive(task: Pick<McpTask, 'status'>): boolean {
  return task.status === 'working' || task.status === 'input_required'
}

export const mcpTaskListRequestSchema = z.object({ sessionId: z.string().min(1) })
export type McpTaskListRequest = z.infer<typeof mcpTaskListRequestSchema>

export const mcpTaskIdRequestSchema = z.object({ sessionId: z.string().min(1), id: z.string().min(1) })
export type McpTaskIdRequest = z.infer<typeof mcpTaskIdRequestSchema>

export const mcpTaskAnswerRequestSchema = z.object({
  sessionId: z.string().min(1),
  id: z.string().min(1),
  key: z.string().min(1),
  answers: z.record(z.string(), z.string()),
})
export type McpTaskAnswerRequest = z.infer<typeof mcpTaskAnswerRequestSchema>

export interface McpTaskChangedEvent {
  sessionId: string
  task: McpTask
}

export function mcpTaskWakeHeader(outcome: 'completed' | 'failed', label: string): string {
  return `An MCP task ended (${outcome}): ${label}`
}

const WAKE_HEADER = /^An MCP task ended \((completed|failed)\): (.+)$/

export interface McpTaskWake {
  outcome: 'completed' | 'failed'
  label: string
  body: string
}

export function mcpTaskWake(text: string): McpTaskWake | null {
  const trimmed = text.trimStart()
  const lineEnd = trimmed.indexOf('\n')
  const header = WAKE_HEADER.exec(lineEnd === -1 ? trimmed : trimmed.slice(0, lineEnd))
  if (!header) return null
  const outcome = header[1] as McpTaskWake['outcome']
  return { outcome, label: header[2]!, body: lineEnd === -1 ? '' : trimmed.slice(lineEnd + 1).trim() }
}
