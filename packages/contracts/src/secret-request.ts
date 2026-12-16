import { z } from 'zod'
import type { QuestionRequest } from './types'
import { vaultFieldNameSchema, vaultItemNameSchema } from './vault-items'

export interface SecretRequestPrompt {
  optional?: boolean
  name: string
  reason: string
  delivery: 'ref' | 'file' | 'app'
  url?: string
  /** The vault item the agent expects (docs/plans/password-vault.md §6): the picker selects it if it exists. */
  item?: string
  /** The card may offer the vault's items and "Save to vault": the session is the machine owner's. */
  vault: boolean
  /** `app` delivery: the app and the secret it declares. */
  app?: { appId: string; appName: string; secret: string }
}

export interface SecretField {
  optional?: boolean
  value: string
  isDeclined: boolean
  /** The vault item chosen in place of a typed value, and the field of it; no field means its secret part. */
  item?: { id: string; field?: string }
  saveAs?: { name: string; alwaysAllowAgents: boolean }
}

/**
 * One answer on the wire: a typed value; a vault item; or a typed value that the
 * host also saves to the vault. Only the machine owner may name or save an item.
 */
export const secretAnswerValueSchema = z.union([
  z.string().min(1).transform((value) => ({ value })),
  z.object({ skip: z.literal(true) }).strict(),
  z.object({ itemId: z.string().min(1).max(64), field: vaultFieldNameSchema.optional() }).strict(),
  z.object({ value: z.string().min(1), saveAs: z.object({ name: vaultItemNameSchema, alwaysAllowAgents: z.boolean() }).strict() }).strict(),
])
export type SecretAnswerValue = z.input<typeof secretAnswerValueSchema>
export type ParsedSecretAnswer = z.output<typeof secretAnswerValueSchema>

export function secretFieldLabel(prompt: SecretRequestPrompt): string {
  return prompt.optional ? `${prompt.name} (optional)` : prompt.name
}

export function isSecretRequest(request: QuestionRequest): boolean {
  return request.kind === 'secret'
}

export function secretRequestPrompts(request: Pick<QuestionRequest, 'questions' | 'message'>): SecretRequestPrompt[] {
  const fallbackReason = request.message?.trim() || 'The agent did not say why it asks.'
  if (!request.questions.length) return [{ name: 'A secret', reason: fallbackReason, delivery: 'ref', vault: false }]
  return request.questions.map((question) => {
    const prompt: SecretRequestPrompt = {
      name: question.header?.trim() || 'A secret',
      reason: question.question.trim() || fallbackReason,
      delivery: question.secretDelivery === 'file' || question.secretDelivery === 'app' ? question.secretDelivery : 'ref',
      vault: question.secretVault === true,
    }
    if (question.secretOptional === true) prompt.optional = true
    if (question.secretUrl) prompt.url = question.secretUrl
    if (question.secretItem) prompt.item = question.secretItem
    if (question.secretApp) prompt.app = question.secretApp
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
  if (prompt.delivery === 'file') return "Not in the transcript. The agent's commands can read it from a private file for 24 hours."
  if (prompt.delivery === 'app') return 'Kept on the host for the app. The agent never sees it.'
  return 'Kept on the host. The agent never sees it.'
}

export function canSubmitSecret(value: string): boolean {
  return value.length > 0
}

function isFieldReady(field: SecretField): boolean {
  if (field.isDeclined || field.item || (field.optional && !field.value)) return true
  if (field.saveAs && !field.saveAs.name.trim()) return false
  return canSubmitSecret(field.value)
}

export function canSubmitSecrets(fields: readonly SecretField[]): boolean {
  return fields.every(isFieldReady) && fields.some((field) => !field.isDeclined && (field.item || canSubmitSecret(field.value)))
}

export function secretAnswer(fields: SecretField[]): (SecretAnswerValue | null)[] {
  return fields.map((field): SecretAnswerValue | null => {
    if (field.isDeclined) return null
    if (field.item) return field.item.field ? { itemId: field.item.id, field: field.item.field } : { itemId: field.item.id }
    if (field.optional && !field.value) return { skip: true }
    if (field.saveAs) return { value: field.value, saveAs: { name: field.saveAs.name.trim(), alwaysAllowAgents: field.saveAs.alwaysAllowAgents } }
    return field.value
  })
}

export interface SecretOutcomeRecord {
  name: string
  status: 'saved' | 'declined' | 'bound' | 'failed'
  delivery?: 'file'
  /** The vault item that gave the value. */
  item?: string
}

export function isSecretTool(name: string | undefined): boolean {
  return !!name && /(?:^|[._])request_secret$/.test(name)
}

const CANCELLED_RESULT = '{"status":"cancelled"}'

const resultSchema = z.object({
  secrets: z.array(z.object({ name: z.string(), status: z.enum(['saved', 'declined', 'bound', 'failed']), path: z.string().optional(), item: z.string().optional() })),
})

export function secretOutcomesFromResult(content: string): SecretOutcomeRecord[] | undefined {
  if (content === CANCELLED_RESULT) return []
  if (!content.startsWith('{"secrets":[')) return undefined
  try {
    const parsed = resultSchema.safeParse(JSON.parse(content))
    if (!parsed.success) return undefined
    return parsed.data.secrets.map(({ name, status, path, item }) => {
      const record: SecretOutcomeRecord = path === undefined ? { name, status } : { name, status, delivery: 'file' }
      if (item) record.item = item
      return record
    })
  } catch {
    return undefined
  }
}

export interface SecretReceiptRow {
  name: string
  outcome: 'saved' | 'declined' | 'ended' | 'failed'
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
  return outcomes.map(({ name, status, delivery, item }) => {
    if (status === 'declined') return { name, outcome: 'declined', label: 'Declined' }
    if (status === 'failed') return { name, outcome: 'failed', label: item ? `Could not read ${item}` : 'Could not read' }
    if (status === 'bound') return { name, outcome: 'saved', label: item ? `Set for the app from ${item}` : 'Set for the app' }
    const from = item ? ` from ${item}` : ''
    return { name, outcome: 'saved', label: delivery === 'file' ? `Saved for the agent's commands${from}` : `Saved securely${from}` }
  })
}

export function secretReceiptText(rows: SecretReceiptRow[]): string {
  return rows.map((row) => `${row.name} · ${row.label}`).join(', ')
}
