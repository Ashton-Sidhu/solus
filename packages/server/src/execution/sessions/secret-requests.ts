import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { SECRET_FILE_TTL_MS, SECRET_REF_TTL_MS } from '@solus/contracts/agent-tools'
import type { QuestionItem } from '@solus/contracts/types'
import { secretAnswerValueSchema, type SecretAnswerValue } from '@solus/contracts/secret-request'
import { primaryFieldName } from '@solus/contracts/vault-items'
import type { ProcessUser } from '../../cli-env'
import { createLogger } from '../../logger'
import { currentIdentity, currentPersonKey } from '../../connection-credentials/acting-scope'
import { isMachineOwner } from '../../connection-credentials/connection-credentials'
import { vault } from '../../vault/vault'
import { applyMemberFiles } from '../seats/member-files'
import type { AgentToolContext } from '../agents/tools/agent-tool'

const log = createLogger('SessionRuntime', 'secret-requests.ts')


interface WaitingRequest {
  sessionId: string
  count: number
  vaultOpen: boolean
  resolve: (values: (SecretAnswerValue | null)[] | null) => void
}

interface StoredSecret {
  value: string
  sessionId: string
  expiresAt: number
}

interface SecretFile {
  user: ProcessUser | null
  expiresAt: number
}

const waiting = new Map<string, WaitingRequest>()
const refs = new Map<string, StoredSecret>()
const files = new Map<string, SecretFile>()

function sweep(now: number): void {
  for (const [ref, stored] of refs) if (stored.expiresAt <= now) refs.delete(ref)
}

export interface SecretAppTarget {
  appId: string
  appName: string
  secret: string
  bind: (binding: { value: string } | { item: string; field: string }) => Promise<void>
}

export interface SecretAsk {
  name: string
  reason: string
  delivery?: 'ref' | 'file' | 'app'
  url?: string
  item?: string
  app?: SecretAppTarget
}

export type SecretOutcome =
  | { name: string; status: 'saved'; secretRef: string; item?: string }
  | { name: string; status: 'saved'; path: string; item?: string }
  | { name: string; status: 'bound'; item?: string }
  | { name: string; status: 'declined' }
  | { name: string; status: 'failed'; reason: string; item?: string }

export type SecretRequestOutcome =
  | { secrets: SecretOutcome[] }
  | { status: 'cancelled' }

export async function requestSecrets(context: AgentToolContext, asks: SecretAsk[]): Promise<SecretRequestOutcome> {
  const sessionId = context.sessionId()
  if (!sessionId) throw new Error('request_secret needs a session.')
  if (!asks.length) throw new Error('request_secret needs at least one secret.')
  const identity = asks.some((ask) => ask.delivery === 'file') ? currentIdentity('a secret file') : null
  const vaultOpen = isMachineOwner(currentPersonKey())
  const mayGive = (ask: SecretAsk) => vaultOpen && !!ask.item && ask.delivery !== 'app'
  const given: (SecretAnswerValue | null | undefined)[] = asks.some(mayGive) ? await Promise.all(asks.map(async (ask) => {
    if (!mayGive(ask)) return undefined
    const item = await vault().itemNamed(ask.item!)
    return item?.alwaysAllowAgents ? { itemId: item.id } : undefined
  })) : asks.map(() => undefined)
  const carded = asks.flatMap((ask, index) => (given[index] === undefined ? [{ ask, index }] : []))
  const questionId = `secret-${randomBytes(12).toString('hex')}`
  const values = carded.length === 0 ? [] : await new Promise<(SecretAnswerValue | null)[] | null>((resolve) => {
    const finish = (answer: (SecretAnswerValue | null)[] | null) => {
      if (!waiting.delete(questionId)) return
      context.emit({ type: 'permission_resolved', questionId })
      resolve(answer)
    }
    waiting.set(questionId, { sessionId, count: carded.length, vaultOpen, resolve: finish })
    if (context.abortSignal.aborted) return finish(null)
    context.abortSignal.addEventListener('abort', () => finish(null), { once: true })
    context.emit({
      type: 'question_request',
      questionId,
      kind: 'secret',
      questions: carded.map(({ ask }) => {
        const question: QuestionItem = { header: ask.name, question: ask.reason, options: [], multiSelect: false }
        if (ask.delivery === 'file' || ask.delivery === 'app') question.secretDelivery = ask.delivery
        if (ask.url) question.secretUrl = ask.url
        if (ask.item) question.secretItem = ask.item
        if (vaultOpen) question.secretVault = true
        if (ask.app) question.secretApp = { appId: ask.app.appId, appName: ask.app.appName, secret: ask.app.secret }
        return question
      }),
    })
  })
  if (values === null) {
    log.info('secret_request_cancelled', { sessionId, questionId })
    return { status: 'cancelled' }
  }
  carded.forEach(({ index }, position) => { given[index] = values[position] })
  const now = Date.now()
  sweep(now)
  removeExpiredSecretFiles(now)
  const secrets: SecretOutcome[] = []
  for (const [index, ask] of asks.entries()) secrets.push(await deliver(ask, given[index] ?? null, { sessionId, identity, vaultOpen, now }))
  const saved = secrets.filter((secret) => secret.status === 'saved' || secret.status === 'bound').length
  log.info('secret_request_answered', { sessionId, questionId, saved, declined: secrets.length - saved, carded: carded.length })
  return { secrets }
}

const SAVED_FIELD = 'credential'

async function deliver(ask: SecretAsk, answer: SecretAnswerValue | null, at: { sessionId: string; identity: ReturnType<typeof currentIdentity> | null; vaultOpen: boolean; now: number }): Promise<SecretOutcome> {
  if (answer === null) return { name: ask.name, status: 'declined' }
  let value: string
  let item: { id: string; name: string; field: string } | undefined
  try {
    if (typeof answer === 'string') {
      value = answer
    } else if ('itemId' in answer) {
      if (!at.vaultOpen) return { name: ask.name, status: 'failed', reason: 'The vault is not open to this session.' }
      const found = await vault().item(answer.itemId)
      if (!found) return { name: ask.name, status: 'failed', reason: 'The item is not in the vault now.' }
      const field = answer.field ?? primaryFieldName(found.fieldNames) ?? SAVED_FIELD
      item = { id: found.id, name: found.name, field }
      value = await vault().value(found.id, field)
    } else {
      value = answer.value
      if (at.vaultOpen) {
        try {
          const saved = await vault().save({ name: answer.saveAs.name, fields: [{ name: SAVED_FIELD, value }], alwaysAllowAgents: answer.saveAs.alwaysAllowAgents }, 'request')
          item = { id: saved.id, name: saved.name, field: SAVED_FIELD }
        } catch (error) {
          log.warn('secret_request_vault_save_failed', { sessionId: at.sessionId, error: error instanceof Error ? error.message : String(error) })
        }
      }
    }
  } catch (error) {
    return { name: ask.name, status: 'failed', reason: error instanceof Error ? error.message : String(error), ...(item ? { item: item.name } : {}) }
  }
  const named = item ? { item: item.name } : {}
  if (ask.delivery === 'app' && ask.app) {
    await ask.app.bind(item ? { item: item.id, field: item.field } : { value })
    return { name: ask.name, status: 'bound', ...named }
  }
  if (at.identity && ask.delivery === 'file') {
    return { name: ask.name, status: 'saved', path: writeSecretFile(at.identity.secretFilesFolder(), at.identity.processUser(), value, at.now), ...named }
  }
  const ref = `secretref_${randomBytes(18).toString('base64url')}`
  refs.set(ref, { value, sessionId: at.sessionId, expiresAt: at.now + SECRET_REF_TTL_MS })
  return { name: ask.name, status: 'saved', secretRef: ref, ...named }
}

export function answerSecretRequest(sessionId: string, questionId: string, values: (SecretAnswerValue | null)[], answeredByMachineOwner = false): boolean {
  const request = waiting.get(questionId)
  if (!request || request.sessionId !== sessionId) return false
  if (!Array.isArray(values) || values.length !== request.count) return false
  const parsed = values.map((value) => (value === null ? null : secretAnswerValueSchema.safeParse(value)))
  if (parsed.some((result) => result !== null && !result.success)) return false
  const answers = parsed.map((result) => (result === null || !result.success ? null : result.data))
  if (answers.some((answer) => answer !== null && typeof answer !== 'string') && !(request.vaultOpen && answeredByMachineOwner)) return false
  request.resolve(answers)
  return true
}

export function declineSecretRequests(sessionId: string): void {
  for (const [questionId, request] of [...waiting]) {
    if (request.sessionId !== sessionId) continue
    request.resolve(Array.from({ length: request.count }, () => null))
    log.info('secret_request_declined_by_prompt', { sessionId, questionId })
  }
}

function writeSecretFile(folder: string, user: ProcessUser | null, value: string, now: number): string {
  const path = join(folder, randomBytes(16).toString('hex'))
  applyMemberFiles(user, [
    { kind: 'folder', path: folder, mode: 0o700 },
    { kind: 'write', path, content: value, mode: 0o600 },
  ])
  files.set(path, { user, expiresAt: now + SECRET_FILE_TTL_MS })
  setTimeout(() => removeExpiredSecretFiles(Date.now()), SECRET_FILE_TTL_MS).unref()
  return path
}

export function removeExpiredSecretFiles(now: number): void {
  for (const [path, file] of files) {
    if (file.expiresAt > now) continue
    try {
      applyMemberFiles(file.user, [{ kind: 'remove', path }])
      files.delete(path)
    } catch (error) {
      log.warn('secret_file_remove_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }
}

export function takeSecretRef(ref: string, sessionId: string | null, now = Date.now()): string | null {
  sweep(now)
  const stored = refs.get(ref)
  if (!stored || stored.sessionId !== sessionId) return null
  refs.delete(ref)
  return stored.value
}
