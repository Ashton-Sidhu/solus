import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { SECRET_FILE_TTL_MS, SECRET_REF_TTL_MS } from '@solus/contracts/agent-tools'
import type { QuestionItem } from '@solus/contracts/types'
import type { ProcessUser } from '../../cli-env'
import { createLogger } from '../../logger'
import { currentIdentity } from '../../vault/acting-scope'
import { applyMemberFiles } from '../seats/member-files'
import type { AgentToolContext } from '../agents/tools/agent-tool'

const log = createLogger('SessionRuntime', 'secret-requests.ts')


interface WaitingRequest {
  sessionId: string
  count: number
  resolve: (values: (string | null)[] | null) => void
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

export interface SecretAsk {
  name: string
  reason: string
  delivery?: 'ref' | 'file'
  url?: string
}

export type SecretOutcome =
  | { name: string; status: 'saved'; secretRef: string }
  | { name: string; status: 'saved'; path: string }
  | { name: string; status: 'declined' }

export type SecretRequestOutcome =
  | { secrets: SecretOutcome[] }
  | { status: 'cancelled' }

export async function requestSecrets(context: AgentToolContext, asks: SecretAsk[]): Promise<SecretRequestOutcome> {
  const sessionId = context.sessionId()
  if (!sessionId) throw new Error('request_secret needs a session.')
  if (!asks.length) throw new Error('request_secret needs at least one secret.')
  const identity = asks.some((ask) => ask.delivery === 'file') ? currentIdentity('a secret file') : null
  const questionId = `secret-${randomBytes(12).toString('hex')}`
  const values = await new Promise<(string | null)[] | null>((resolve) => {
    const finish = (answer: (string | null)[] | null) => {
      if (!waiting.delete(questionId)) return
      context.emit({ type: 'permission_resolved', questionId })
      resolve(answer)
    }
    waiting.set(questionId, { sessionId, count: asks.length, resolve: finish })
    if (context.abortSignal.aborted) return finish(null)
    context.abortSignal.addEventListener('abort', () => finish(null), { once: true })
    context.emit({
      type: 'question_request',
      questionId,
      kind: 'secret',
      questions: asks.map((ask) => {
        const question: QuestionItem = { header: ask.name, question: ask.reason, options: [], multiSelect: false }
        if (ask.delivery === 'file') question.secretDelivery = 'file'
        if (ask.url) question.secretUrl = ask.url
        return question
      }),
    })
  })
  if (values === null) {
    log.info('secret_request_cancelled', { sessionId, questionId })
    return { status: 'cancelled' }
  }
  const now = Date.now()
  sweep(now)
  removeExpiredSecretFiles(now)
  const secrets = asks.map((ask, index): SecretOutcome => {
    const value = values[index]
    if (value === null) return { name: ask.name, status: 'declined' }
    if (identity && ask.delivery === 'file') {
      return { name: ask.name, status: 'saved', path: writeSecretFile(identity.secretFilesFolder(), identity.processUser(), value, now) }
    }
    const ref = `secretref_${randomBytes(18).toString('base64url')}`
    refs.set(ref, { value, sessionId, expiresAt: now + SECRET_REF_TTL_MS })
    return { name: ask.name, status: 'saved', secretRef: ref }
  })
  const saved = secrets.filter((secret) => secret.status === 'saved').length
  log.info('secret_request_answered', { sessionId, questionId, saved, declined: secrets.length - saved })
  return { secrets }
}

export function answerSecretRequest(sessionId: string, questionId: string, values: (string | null)[]): boolean {
  const request = waiting.get(questionId)
  if (!request || request.sessionId !== sessionId) return false
  if (!Array.isArray(values) || values.length !== request.count) return false
  if (!values.every((value) => value === null || value.length > 0)) return false
  request.resolve(values)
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
