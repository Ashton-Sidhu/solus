import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { z } from 'zod'
import { TextGenerator } from '../agents/text-generator'
import type { AgentDispatcher } from '../agents/agent-runner'
import type { AgentTool } from '../agents/tools/agent-tool'
import { createLogger } from '../../logger'
import {
  type ReasoningEffort,
  type SessionGeneratedMetadata,
  type SessionMetadataAttachment,
  type SessionMetadataGenerationContext,
} from '@solus/contracts/types'
import { resolveTextGenerationModel } from '../../host/settings'
import { DEFAULT_TEXT_GENERATION_MODELS, type ExecutionPreferences } from '@solus/contracts/settings'
import { resolvePromptImages } from '../agents/prompt-image-refs'
import type { SeatResolver, TurnSeat } from '../seats/seat-manager'
import { writingBackendFor, type WritingProvider } from '../agents/writing-backend'

const log = createLogger('main', 'session-title')

const MAX_TITLE_LENGTH = 48
const MAX_DESCRIPTION_LENGTH = 1_000
const METADATA_ATTEMPTS = 3
const METADATA_ATTEMPT_TIMEOUT_MS = 20_000

const METADATA_REASONING_EFFORT: ReasoningEffort = 'low'

const sessionMetadataSchema = z.object({
  title: z.string(),
  description: z.string(),
})

function attachmentPromptLines(attachments: SessionMetadataAttachment[] | undefined): string[] {
  if (!attachments?.length) return []
  return [
    '',
    'Attachment metadata:',
    ...attachments.slice(0, 8).map((attachment) => {
      const name = attachment.name.replace(/[\r\n]+/g, ' ').slice(0, 200)
      const details = [attachment.type, attachment.mimeType, attachment.size !== undefined ? `${attachment.size} bytes` : undefined]
        .filter(Boolean)
        .join(', ')
      return `- ${name} (${details})`
    }),
  ]
}

function buildSessionMetadataPrompt(
  promptText: string,
  attachments?: SessionMetadataAttachment[],
): string {
  return [
    'Generate a title that will help the user recognize this Solus session weeks later.',
    `Submit both by calling ${SESSION_METADATA_TOOL_NAME} exactly once — that call is your whole answer.`,
    '',
    'Before answering, silently reduce the request to:',
    '- Subject: What system, feature, or problem is this really about?',
    '- Outcome: What does the user ultimately want to understand or change?',
    '- Incidental instructions: What only describes how the agent should do the work?',
    '',
    'Title the subject and outcome. Discard incidental instructions.',
    '',
    'Title rules:',
    '- 3-8 words, fewer than 40 characters.',
    '- Use a compact noun phrase or clear action phrase.',
    '- Capture the umbrella goal when the request lists several symptoms or steps.',
    '- Name the product change, not the mock, plan, report, branch, or PR used to produce it.',
    '- Models, subagents, tools, output formats, and monitoring instructions do not belong in the title unless they are themselves the topic.',
    '- For reviews, name what is being reviewed and the relevant concern. Avoid generic titles such as "Review PR 123" when the input reveals the subject.',
    '- For research, name the question domain rather than the requested research process.',
    '- Do not claim the work is complete.',
    '- Do not copy and truncate the user\'s message.',
    '- Avoid project names already visible in the UI, quotes, labels, filler, and trailing punctuation.',
    '- Use attached images as primary context for UI issues.',
    '- When a URL is the only source of the subject, open it with your web tool.',
    '- If a linked PR or issue cannot be read, fall back to the user\'s stated action plus its number, such as "Take Over PR 8588". This is the one case where a PR or issue number belongs in the title.',
    '',
    'Description rules:',
    'The description is a concise Markdown paragraph stating the requested outcome and important context.',
    'Write the description as the ticket itself, not as commentary about the input or the user.',
    'Do not explain, reason, acknowledge, mention the task, or write any prose.',
    'Follow these instructions exactly, no exceptions.',
    '',
    'User message:',
    promptText,
    ...attachmentPromptLines(attachments),
  ].join('\n')
}

const SESSION_METADATA_TOOL_NAME = 'submit_session_metadata'

function createSessionMetadataTool(capture: (metadata: SessionGeneratedMetadata) => void): AgentTool {
  return {
    name: SESSION_METADATA_TOOL_NAME,
    description: [
      'Submit the name and ticket description for this Solus session. Call this EXACTLY ONCE,',
      'as your only action — the arguments ARE the answer, so do not also write prose.',
    ].join('\n'),
    inputFields: {
      title: z.string().describe('3-8 words and fewer than 40 characters naming the durable subject and outcome.'),
      description: z.string().describe('A concise Markdown ticket description of the requested outcome and context.'),
    },
    requiresApproval: false,
    execute: async (args) => {
      const parsed = sessionMetadataSchema.parse(args)
      const { title, description } = parsed
      if (!title.trim()) return { ok: false, text: 'title must be a non-empty string' }
      if (!description.trim()) return { ok: false, text: 'description must be a non-empty string' }
      capture({ title, description })
      return { ok: true, text: `Named the session "${title}" and described its ticket.` }
    },
  }
}

export function sanitizeTitle(raw: string): string | null {
  const line = raw
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*>]|\d+[.)])\s*/, '').replace(/[`*_#]/g, '').trim())
    .find((l) => l.length > 0)
  if (!line) return null
  const cleaned = line
    .replace(/^(?:title|name)\s*:\s*/i, '')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/[.,;:!]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return null
  return cleaned.length > MAX_TITLE_LENGTH ? cleaned.slice(0, MAX_TITLE_LENGTH).trimEnd() : cleaned
}

function sanitizeDescription(raw: string): string | null {
  const cleaned = raw.trim()
  if (!cleaned) return null
  return cleaned.length > MAX_DESCRIPTION_LENGTH
    ? cleaned.slice(0, MAX_DESCRIPTION_LENGTH).trimEnd()
    : cleaned
}

export function generateSessionMetadata(
  dispatcher: AgentDispatcher,
  promptText: string,
  cwd: string,
  context: SessionMetadataGenerationContext | undefined,
  seatFor: SeatResolver | undefined,
  organizationId: string,
  preferences: ExecutionPreferences | undefined,
): Promise<SessionGeneratedMetadata | null> {
  const sessionId = context?.sessionId
  if (!sessionId) return runSessionMetadata(dispatcher, promptText, cwd, context, seatFor, organizationId, preferences)
  const running = metadataRunsBySession.get(sessionId)
  if (running) {
    log.info('session_metadata_joined_inflight', { sessionId })
    return running
  }
  const run = runSessionMetadata(dispatcher, promptText, cwd, context, seatFor, organizationId, preferences)
    .finally(() => metadataRunsBySession.delete(sessionId))
  metadataRunsBySession.set(sessionId, run)
  return run
}

const metadataRunsBySession = new Map<string, Promise<SessionGeneratedMetadata | null>>()

async function runSessionMetadata(
  dispatcher: AgentDispatcher,
  promptText: string,
  cwd: string,
  context: SessionMetadataGenerationContext | undefined,
  seatFor: SeatResolver | undefined,
  organizationId: string,
  preferences: ExecutionPreferences | undefined,
): Promise<SessionGeneratedMetadata | null> {
  const trimmed = promptText.trim()
  if (!trimmed) return null
  const backend = await writingBackendFor(resolveTextGenerationModel(preferences), seatFor, organizationId)
  if (!backend) return null
  return generateMetadataWith(dispatcher, backend.provider, trimmed, cwd, backend.model, context, backend.seat, organizationId)
}

export async function generateMetadataWith(
  dispatcher: AgentDispatcher,
  provider: WritingProvider,
  trimmed: string,
  cwd: string,
  selectedModel?: string,
  context?: SessionMetadataGenerationContext,
  seat?: TurnSeat,
  organizationId: string = LOCAL_ORGANIZATION_ID,
): Promise<SessionGeneratedMetadata | null> {
  const model = selectedModel ?? DEFAULT_TEXT_GENERATION_MODELS[provider]
  const sessionId = context?.sessionId
  let imageAttachments = context?.imageAttachments
  try {
    imageAttachments = await resolvePromptImages(context ?? {})
  } catch (err) {
    log.warn('session_title_attachment_failed', { sessionId, error: String(err) })
  }
  const generator = new TextGenerator(dispatcher)
  const prompt = buildSessionMetadataPrompt(trimmed, context?.attachments)
  const hasLink = /https?:\/\//i.test(trimmed)

  for (let attempt = 1; attempt <= METADATA_ATTEMPTS; attempt++) {
    let submitted = null as SessionGeneratedMetadata | null
    const submission = new AbortController()
    const startedAt = Date.now()
    try {
      await generator.generate({
        organizationId,
        provider,
        cwd,
        prompt,
        model,
        reasoningEffort: METADATA_REASONING_EFFORT,
        imageAttachments,
        tools: [createSessionMetadataTool((metadata) => {
          submitted = metadata
          submission.abort()
        })],
        abortSignal: submission.signal,
        seat,
        unattended: true,
        bare: { webAccess: hasLink },
        maxTurns: hasLink ? 4 : 2,
        timeoutMs: METADATA_ATTEMPT_TIMEOUT_MS,
      })
    } catch (err) {
      log.warn('session_title_failed', { sessionId, provider, model, attempt, error: String(err) })
    }

    const title = sanitizeTitle(submitted?.title ?? '')
    const description = sanitizeDescription(submitted?.description ?? '')
    log.info('session_metadata_generated', {
      sessionId,
      provider,
      model,
      attempt,
      durationMs: Date.now() - startedAt,
      structured: !!submitted,
      titled: !!title,
      described: !!description,
    })
    if (title && description) return { title, description }
  }
  return null
}
