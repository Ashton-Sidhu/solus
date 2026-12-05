import { z } from 'zod'
import type { QuestionRequest } from './types'

export interface SecretRequestPrompt {
  name: string
  reason: string
  delivery: 'ref' | 'file'
  url?: string
}

export interface SecretField {
  value: string
  isDeclined: boolean
}

export function isSecretRequest(request: QuestionRequest): boolean {
  return request.kind === 'secret'
}

export function secretRequestPrompts(request: Pick<QuestionRequest, 'questions' | 'message'>): SecretRequestPrompt[] {
  const fallbackReason = request.message?.trim() || 'The agent did not say why it asks.'
  if (!request.questions.length) return [{ name: 'A secret', reason: fallbackReason, delivery: 'ref' }]
  return request.questions.map((question) => {
    const prompt: SecretRequestPrompt = {
      name: question.header?.trim() || 'A secret',
      reason: question.question.trim() || fallbackReason,
      delivery: question.secretDelivery === 'file' ? 'file' : 'ref',
    }
    if (question.secretUrl) prompt.url = question.secretUrl
    return prompt
  })
}

export function secretPageUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.host !== '' ? url : null
  } catch {
    return null
  }
}


const REASON_LINK = /`(https?:\/\/[^`\s]+)`|<(https?:\/\/[^>\s]+)>|\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))+)\)|(https?:\/\/[^\s<>"'`[\]]+)/gi

function trimBareLink(link: string): string {
  let end = link.length
  while (end > 0 && '.,;:!?)*_'.includes(link[end - 1])) {
    const kept = link.slice(0, end)
    if (link[end - 1] === ')' && kept.split('(').length > kept.split(')').length - 1) break
    end -= 1
  }
  return link.slice(0, end)
}

function reasonLink(reason: string): string | undefined {
  const links = new Set<string>()
  for (const [, ticked, angled, target, bare] of reason.matchAll(REASON_LINK)) {
    const link = ticked ?? angled ?? target ?? trimBareLink(bare)
    links.add(secretPageUrl(link)?.href ?? link)
  }
  return links.size === 1 ? [...links][0] : undefined
}

export function secretRequestLink(prompt: Pick<SecretRequestPrompt, 'url' | 'reason'>): { href: string; host: string } | null {
  const raw = prompt.url ?? reasonLink(prompt.reason)
  const url = raw === undefined ? null : secretPageUrl(raw)
  return url === null ? null : { href: url.href, host: url.host }
}

export const SECRET_PLACEHOLDER = 'Paste the secret'

export function secretPrivacyNote(prompt: Pick<SecretRequestPrompt, 'delivery'>): string {
  return prompt.delivery === 'file'
    ? "Not in the transcript. The agent's commands can read it from a private file for 24 hours."
    : 'Kept on the host. The agent never sees it.'
}

export function canSubmitSecret(value: string): boolean {
  return value.length > 0
}

export function canSubmitSecrets(fields: SecretField[]): boolean {
  return fields.length > 0 && fields.every((field) => field.isDeclined || canSubmitSecret(field.value))
}

export function secretAnswer(fields: SecretField[]): (string | null)[] {
  return fields.map((field) => (field.isDeclined ? null : field.value))
}

export interface SecretOutcomeRecord {
  name: string
  status: 'saved' | 'declined'
  delivery?: 'file'
}

export function isSecretTool(name: string | undefined): boolean {
  return !!name && /(?:^|[._])request_secret$/.test(name)
}

const CANCELLED_RESULT = '{"status":"cancelled"}'

const resultSchema = z.object({
  secrets: z.array(z.object({ name: z.string(), status: z.enum(['saved', 'declined']), path: z.string().optional() })),
})

export function secretOutcomesFromResult(content: string): SecretOutcomeRecord[] | undefined {
  if (content === CANCELLED_RESULT) return []
  if (!content.startsWith('{"secrets":[')) return undefined
  try {
    const parsed = resultSchema.safeParse(JSON.parse(content))
    if (!parsed.success) return undefined
    return parsed.data.secrets.map(({ name, status, path }) => (path === undefined ? { name, status } : { name, status, delivery: 'file' }))
  } catch {
    return undefined
  }
}

export interface SecretReceiptRow {
  name: string
  outcome: 'saved' | 'declined' | 'ended'
  label: string
}

const inputSchema = z.object({ secrets: z.array(z.object({ name: z.string() })) })

function askedNames(toolInput: string | undefined): string[] {
  try {
    return inputSchema.parse(JSON.parse(toolInput ?? '')).secrets.map((secret) => secret.name)
  } catch {
    return []
  }
}

export function secretReceiptRows(outcomes: SecretOutcomeRecord[], toolInput: string | undefined): SecretReceiptRow[] {
  if (outcomes.length === 0) {
    const names = askedNames(toolInput)
    return (names.length ? names : ['Secret request']).map((name) => ({ name, outcome: 'ended', label: 'Request ended' }))
  }
  return outcomes.map(({ name, status, delivery }) => {
    if (status === 'declined') return { name, outcome: 'declined', label: 'Declined' }
    return { name, outcome: 'saved', label: delivery === 'file' ? "Saved for the agent's commands" : 'Saved securely' }
  })
}

export function secretReceiptText(rows: SecretReceiptRow[]): string {
  return rows.map((row) => `${row.name} · ${row.label}`).join(', ')
}
