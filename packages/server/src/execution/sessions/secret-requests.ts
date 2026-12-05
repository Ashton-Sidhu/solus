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

/**
 * Secret requests, a session facility (docs/plans/webhooks.md §3.6): an agent asks
 * the person for a secret — an API key, a signing secret, a password — through a
 * private card. The value never goes into the transcript, the tool output, or the
 * model; the agent gets a one-use `secretRef`. A secretRef works once, only for the
 * session that asked, and ends after 15 minutes. A tool that needs a credential takes
 * a `secretRef` field and calls `takeSecretRef`; the webhook tools are the first.
 *
 * A secret asked with `delivery: 'file'` is for the agent's own commands (a CLI
 * token): it is written to a private file in the acting identity's secrets folder,
 * as that identity's OS user, and the agent gets the path. The card tells the
 * person that the agent's commands can read it. The file is removed after
 * `SECRET_FILE_TTL_MS`; the host's folder is also emptied at each process start.
 *
 * One card asks for one or more secrets, and the person saves or declines each one.
 * The card is a `question_request` of kind `secret`, so it shows and closes like
 * any request a run waits on. A message the person sends while it is open
 * declines it (`declineSecretRequests`), unless they queue the message.
 * Its answer does not use `respondQuestion`: that
 * path reports answers to the run's orchestrator. It comes through
 * `secretRequestAnswer`, which only this module reads.
 *
 * The vault (docs/plans/password-vault.md §6): in a session of the machine
 * owner, the card offers the vault's items and "Save to vault", and an ask that
 * names an item set to "Always allow agents" is given at once, with no card. An
 * ask with `delivery: 'app'` binds the chosen item or value to an app secret.
 * The agent never picks the item, and a value read from the vault goes out by
 * the same ref or file as a typed one.
 */

interface WaitingRequest {
  sessionId: string
  /** How many secrets the card asks for; an answer has one value for each. */
  count: number
  /** The session is the machine owner's: an answer may name a vault item or save to the vault. */
  vaultOpen: boolean
  /** One answer per secret, null for a declined one; null for the whole card when the run stops. */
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
/** Each file this process wrote, by path, until it is removed. */
const files = new Map<string, SecretFile>()

function sweep(now: number): void {
  for (const [ref, stored] of refs) if (stored.expiresAt <= now) refs.delete(ref)
}

/** What an `app` ask binds: the app secret, and how the host sets it. */
export interface SecretAppTarget {
  appId: string
  appName: string
  secret: string
  bind: (binding: { value: string } | { item: string; field: string }) => Promise<void>
}

/** One secret the agent asks for: what it is, for the person, and why; `file` for its own commands, `app` for an app secret. */
export interface SecretAsk {
  name: string
  reason: string
  delivery?: 'ref' | 'file' | 'app'
  /** The http(s) page where the person gets it; the tool checks the scheme. */
  url?: string
  /** The vault item the agent expects, by name. */
  item?: string
  /** `app` delivery only. */
  app?: SecretAppTarget
}

/** What one secret came to: saved with its ref or its file, bound to the app, declined by the person, or a vault item that could not be read. */
export type SecretOutcome =
  | { name: string; status: 'saved'; secretRef: string; item?: string }
  | { name: string; status: 'saved'; path: string; item?: string }
  | { name: string; status: 'bound'; item?: string }
  | { name: string; status: 'declined' }
  | { name: string; status: 'failed'; reason: string; item?: string }

/** What a card came to: an outcome for each secret, in the order asked, or a run that stopped first. */
export type SecretRequestOutcome =
  | { secrets: SecretOutcome[] }
  | { status: 'cancelled' }

/** Shows one card for all the secrets and waits for the person, or for the run to stop. */
export async function requestSecrets(context: AgentToolContext, asks: SecretAsk[]): Promise<SecretRequestOutcome> {
  const sessionId = context.sessionId()
  if (!sessionId) throw new Error('request_secret needs a session.')
  if (!asks.length) throw new Error('request_secret needs at least one secret.')
  // The tool runs in the actor's scope: a file is theirs, readable by the processes they start.
  const identity = asks.some((ask) => ask.delivery === 'file') ? currentIdentity('a secret file') : null
  // The vault is the machine owner's alone (decision 1): another person's session sees no item.
  const vaultOpen = isMachineOwner(currentPersonKey())
  // An item set to "Always allow agents" is given with no card; never an app binding, which the person picks.
  const mayGive = (ask: SecretAsk) => vaultOpen && !!ask.item && ask.delivery !== 'app'
  // Only an ask that names an item waits for the vault: any other card shows at once.
  const given: (SecretAnswerValue | null | undefined)[] = asks.some(mayGive) ? await Promise.all(asks.map(async (ask) => {
    if (!mayGive(ask)) return undefined
    const item = await vault().itemNamed(ask.item!)
    return item?.alwaysAllowAgents ? { itemId: item.id } : undefined
  })) : asks.map(() => undefined)
  const carded = asks.flatMap((ask, index) => (given[index] === undefined ? [{ ask, index }] : []))
  const questionId = `secret-${randomBytes(12).toString('hex')}`
  const values = carded.length === 0 ? [] : await new Promise<(SecretAnswerValue | null)[] | null>((resolve) => {
    // The card closes at once, in the call that answers it: a prompt that
    // declines it (`declineSecretRequests`) finds the turn running again.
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
      // One field per secret: the header names it and the question says why the agent asks.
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

/** The field a typed value takes when the person saves it to the vault. */
const SAVED_FIELD = 'credential'

/** Turns one answer into its outcome: a value from the card or the vault, sent as a ref, a file, or an app binding. */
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
          // The value still goes to the agent; only the save failed, for example a name that is taken.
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

/**
 * The person's answer from the card: one answer for each secret, in the order asked,
 * null for each one they decline. False when the session is not waiting on that card
 * or the answer does not fit it. An answer that names or saves a vault item needs
 * the machine owner on both sides: the session's and the person who answers.
 */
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

/**
 * Declines every secret on each card `sessionId` waits on: the person sent a
 * message instead of an answer. Each card closes as declined, the turn goes on,
 * and the message reaches the agent.
 */
export function declineSecretRequests(sessionId: string): void {
  for (const [questionId, request] of [...waiting]) {
    if (request.sessionId !== sessionId) continue
    request.resolve(Array.from({ length: request.count }, () => null))
    log.info('secret_request_declined_by_prompt', { sessionId, questionId })
  }
}

/** Writes one value to a new owner-only file and keeps it until it expires. */
function writeSecretFile(folder: string, user: ProcessUser | null, value: string, now: number): string {
  const path = join(folder, randomBytes(16).toString('hex'))
  applyMemberFiles(user, [
    { kind: 'folder', path: folder, mode: 0o700 },
    { kind: 'write', path, content: value, mode: 0o600 },
  ])
  files.set(path, { user, expiresAt: now + SECRET_FILE_TTL_MS })
  // A timer for each file, so a file goes on time also when no card follows. It does not hold the process open.
  setTimeout(() => removeExpiredSecretFiles(Date.now()), SECRET_FILE_TTL_MS).unref()
  return path
}

/** Removes every secret file whose time is over. */
export function removeExpiredSecretFiles(now: number): void {
  for (const [path, file] of files) {
    if (file.expiresAt > now) continue
    try {
      applyMemberFiles(file.user, [{ kind: 'remove', path }])
      files.delete(path)
    } catch (error) {
      // Kept, so the next sweep tries again.
      log.warn('secret_file_remove_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }
}

/** The value behind a secretRef, once, for the session that asked; null when it is unknown, used, expired, or another session's. */
export function takeSecretRef(ref: string, sessionId: string | null, now = Date.now()): string | null {
  sweep(now)
  const stored = refs.get(ref)
  if (!stored || stored.sessionId !== sessionId) return null
  refs.delete(ref)
  return stored.value
}
