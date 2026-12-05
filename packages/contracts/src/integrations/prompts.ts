
import { z } from 'zod'
import type { Attachment } from '../types'

export const MAX_MCP_PROMPT_TEXT_CHARS = 100_000
export const MAX_MCP_PROMPT_ARGUMENT_CHARS = 20_000
export const MAX_MCP_PROMPTS_PER_SERVER = 200

export interface IntegrationPromptArgument {
  name: string
  description?: string
  required: boolean
}

export interface IntegrationPrompt {
  integrationId: string
  integrationName: string
  command: string
  name: string
  title?: string
  description?: string
  arguments: IntegrationPromptArgument[]
}

export interface IntegrationPromptSignIn {
  integrationId: string
  integrationName: string
  slug: string
  needs: 'sign-in' | 'environment'
}

export interface IntegrationPromptList {
  prompts: IntegrationPrompt[]
  signIn: IntegrationPromptSignIn[]
}

export const integrationPromptListRequestSchema = z.object({
  projectPath: z.string().min(1).max(4096).optional(),
  codebaseId: z.string().min(1).max(200).optional(),
}).strict()
export type IntegrationPromptListRequest = z.infer<typeof integrationPromptListRequestSchema>

export const integrationPromptGetRequestSchema = z.object({
  integrationId: z.string().min(1),
  name: z.string().min(1).max(400),
  arguments: z.array(z.object({ name: z.string().min(1).max(200), value: z.string().max(MAX_MCP_PROMPT_ARGUMENT_CHARS) }).strict()).max(50),
  sessionId: z.string().min(1).optional(),
  draftId: z.string().min(1).optional(),
}).strict()
export type IntegrationPromptGetRequest = z.infer<typeof integrationPromptGetRequestSchema>

export type IntegrationPromptText =
  | { kind: 'text'; text: string; attachments: Attachment[] }
  | { kind: 'connection-required'; integrationId: string; integrationName: string; needs: IntegrationPromptSignIn['needs'] }

export function integrationPromptCommand(slug: string, name: string): string {
  return `/${slug}:${name.replace(/[^A-Za-z0-9._-]/g, '_')}`
}
