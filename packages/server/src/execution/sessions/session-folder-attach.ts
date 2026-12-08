import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { nextUpdatedAt } from '@solus/client-core/codebases'
import type { Codebase, SessionFolderSource } from '@solus/contracts/codebases'
import { isInsideHostPath } from '@solus/contracts/host-path'
import type { NormalizedEvent, PermissionMode } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import { getInstallationId } from '../../admission/auth'
import { codebasesFor } from '../../data/codebases/codebases'
import { membersOf } from '../../files/codebase-members'
import { readHostList } from '../../host/host-list'
import { createLogger } from '../../logger'
import { realPathOf } from '../../paths'
import { resolveHomePath } from '../../platform/paths'
import { attachTargetOf, automaticAttachTarget } from './attach-target'
import { answerToolQuestionWith } from './input-requests'
import { rootOf } from './session-codebase-formation'

const log = createLogger('SessionRuntime', 'session-folder-attach.ts')

const CODEBASE_NAME_MAX = 200

export type AttachOutcome =
  | { kind: 'attached'; folder: string; addedToCodebase: boolean }
  | { kind: 'available'; folder: string }
  | { kind: 'other-host'; host: string; path: string }
  | { kind: 'refused'; folder: string }
  | { kind: 'not-asked'; folder: string }
  | { kind: 'invalid'; message: string }

export interface AttachAsker {
  emit(event: NormalizedEvent): void
  signal: AbortSignal
}

export interface AttachRequestOptions {
  asker?: AttachAsker
  mode?: PermissionMode
  workingDirectory?: string
  byName?: boolean
}

export const ATTACH_QUESTION_ID = 'attach-folder'
export const ATTACH_QUESTION_ID_PREFIX = 'attach-folder-'
export const ATTACH_CHOICE = {
  session: 'Allow for this session',
  codebase: 'Allow and add to the codebase',
  make: 'Allow and make the codebase',
  sessionOnly: 'Allow for this session only',
  refuse: 'Do not allow',
} as const

export interface AttachCodebase {
  sessionOnly?: boolean
  codebaseName?: string
}

export interface AttachAnswer {
  choice: string | null
  typed: string
}

export function attachAnswerOf(answer: string): AttachAnswer {
  const labels = Object.values(ATTACH_CHOICE).sort((a, b) => b.length - a.length)
  for (const label of labels) {
    if (answer === label) return { choice: label, typed: '' }
    if (answer.startsWith(`${label} — `)) return { choice: label, typed: answer.slice(label.length + 3).trim() }
  }
  return { choice: null, typed: '' }
}

export interface AttachState {
  readonly sessionId: string
  codebaseId: string | null
  codebase: Codebase | null
  openCards: Map<string, Promise<AttachOutcome>>
  refused: Set<string>
}

export interface AttachRequest {
  state: AttachState
  actor: Actor
  source: SessionFolderSource
  mode: PermissionMode | undefined
  temporaryPlaces: readonly string[]
  refresh(): Promise<void>
  holderOf(path: string): Promise<string | null>
  grantedHolderOf(realPath: string): string | null
  attach(folder: string, codebase?: AttachCodebase): Promise<void>
  formationOf(folder: string): Promise<{ name: string; joins: boolean } | null>
  standInFor(member: string): Promise<AttachOutcome | null>
}

export async function requestAttach(request: AttachRequest, path: string, options: AttachRequestOptions = {}): Promise<AttachOutcome> {
  const { state } = request
  const named = resolve(resolveHomePath(path.trim()))
  const otherHost = await rootOnOtherHost(state, named)
  if (otherHost) return otherHost
  const holder = await request.holderOf(named)
  if (holder) return { kind: 'available', folder: holder }
  const target = await attachTargetOf(named)
  if ('refused' in target) return { kind: 'invalid', message: target.refused }
  let { folder } = target

  if (state.codebase && await isMember(state.codebase, folder)) {
    const standIn = await request.standInFor(folder)
    if (standIn) return standIn
    await request.refresh()
    if (await request.holderOf(folder)) return { kind: 'attached', folder, addedToCodebase: false }
    return attachNow(request, folder, false)
  }
  if (!options.byName) {
    const automatic = await automaticAttachTarget(folder, request.temporaryPlaces)
    if ('refused' in automatic) return { kind: 'invalid', message: automatic.refused }
    folder = automatic.folder
  }
  const mode = options.mode ?? request.mode
  if (mode === 'full-access' || mode === 'auto') return attachNow(request, folder, false)
  const realFolder = await realPathOf(folder)
  const attached = request.grantedHolderOf(realFolder)
  if (attached) return { kind: 'available', folder: attached }
  if (state.refused.has(folder)) return { kind: 'refused', folder }
  const open = state.openCards.get(folder)
  if (open) return open
  const { asker } = options
  if (!asker) return { kind: 'not-asked', folder }
  const card = askToAttach(request, folder, asker).finally(() => state.openCards.delete(folder))
  state.openCards.set(folder, card)
  return card
}

async function rootOnOtherHost(state: AttachState, path: string): Promise<AttachOutcome | null> {
  const installationId = getInstallationId()
  const root = state.codebase?.roots.find((each) => each.installationId !== installationId && isInsideHostPath(each.path, path))
  if (!root || await stat(path).catch(() => null)) return null
  const host = readHostList().find((each) => each.installationId === root.installationId)?.label || root.installationId
  return { kind: 'other-host', host, path }
}

async function isMember(codebase: Codebase, folder: string): Promise<boolean> {
  const realPath = await realPathOf(folder)
  for (const member of await membersOf(codebase, getInstallationId(), { includeGitFacts: false })) {
    if (member.state !== 'missing' && await realPathOf(member.path) === realPath) return true
  }
  return false
}

async function attachNow(request: AttachRequest, folder: string, addToCodebase: boolean, codebase?: AttachCodebase): Promise<AttachOutcome> {
  try {
    await request.attach(folder, codebase)
  } catch (error) {
    const holder = await request.holderOf(folder)
    if (holder) return { kind: 'available', folder: holder }
    return { kind: 'invalid', message: error instanceof Error ? error.message : String(error) }
  }
  return { kind: 'attached', folder, addedToCodebase: addToCodebase && await addCodebaseRoot(request.state, folder, request.actor) }
}

async function askToAttach(request: AttachRequest, folder: string, asker: AttachAsker): Promise<AttachOutcome> {
  const { state } = request
  const { sessionId } = state
  const questionId = `${ATTACH_QUESTION_ID_PREFIX}${crypto.randomUUID()}`
  const offer = state.codebase ? null : await request.formationOf(folder)
  const formation = offer && !offer.joins ? offer : null
  const question = formation
    ? `The agent wants to work in the folder "${folder}". Solus then makes the codebase "${formation.name}" from this folder and the project of the session. Allow it?`
    : `The agent wants to work in the folder "${folder}". Allow it?`
  const options = formation
    ? [
        { label: ATTACH_CHOICE.make, description: `The codebase gets the name "${formation.name}". To change the name, type a different one in the answer field.` },
        { label: ATTACH_CHOICE.sessionOnly, description: 'The agent can read and change this folder in this session. No codebase is made.' },
        { label: ATTACH_CHOICE.refuse, description: 'The agent does not get this folder.' },
      ]
    : [
        { label: ATTACH_CHOICE.session, description: 'The agent can read and change this folder in this session.' },
        ...(state.codebase ? [{ label: ATTACH_CHOICE.codebase, description: `Also add the folder to the codebase "${state.codebase.name}".` }] : []),
        { label: ATTACH_CHOICE.refuse, description: 'The agent does not get this folder.' },
      ]
  const answer = await new Promise<string | null>((resolveAnswer) => {
    const stopped = (): void => { stop(); resolveAnswer(null) }
    const stop = answerToolQuestionWith(questionId, (answers) => {
      asker.signal.removeEventListener('abort', stopped)
      resolveAnswer(answers[ATTACH_QUESTION_ID] ?? '')
    })
    if (asker.signal.aborted) { stopped(); return }
    asker.signal.addEventListener('abort', stopped, { once: true })
    asker.emit({
      type: 'question_request',
      questionId,
      questions: [{ id: ATTACH_QUESTION_ID, header: 'Attach folder', question, options, multiSelect: false }],
    })
  })
  if (answer === null) {
    log.info('session_folder_card_answered', { sessionId, path: folder, choice: null })
    return { kind: 'not-asked', folder }
  }
  const { choice, typed } = attachAnswerOf(answer)
  log.info('session_folder_card_answered', { sessionId, path: folder, choice })
  if (formation) {
    if (choice === ATTACH_CHOICE.make) return attachNow(request, folder, false, typed ? { codebaseName: typed.slice(0, CODEBASE_NAME_MAX) } : {})
    if (choice === ATTACH_CHOICE.sessionOnly) return attachNow(request, folder, false, { sessionOnly: true })
  } else {
    if (choice === ATTACH_CHOICE.session) return attachNow(request, folder, false)
    if (choice === ATTACH_CHOICE.codebase && state.codebase) return attachNow(request, folder, true)
  }
  state.refused.add(folder)
  return { kind: 'refused', folder }
}

export async function addCodebaseRoot(state: AttachState, folder: string, actor: Actor): Promise<boolean> {
  const { sessionId } = state
  if (!state.codebaseId) return false
  const installationId = getInstallationId()
  try {
    const codebase = await codebasesFor(actor).get(state.codebaseId)
    if (!codebase || codebase.deletedAt !== null) return false
    if (codebase.roots.some((root) => root.installationId === installationId && isInsideHostPath(root.path, folder))) return false
    state.codebase = await codebasesFor(actor).save({
      ...codebase,
      roots: [...codebase.roots, await rootOf(folder)],
      updatedAt: nextUpdatedAt(codebase, Date.now()),
    })
    log.info('session_codebase_root_added', { sessionId, codebaseId: codebase.id, path: folder })
    return true
  } catch (error) {
    log.warn('session_codebase_root_failed', { sessionId, path: folder, error: error instanceof Error ? error.message : String(error) })
    return false
  }
}
