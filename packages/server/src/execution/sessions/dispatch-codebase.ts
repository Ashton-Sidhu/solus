import { basename } from 'node:path'
import { nextUpdatedAt, rootRefusal } from '@solus/client-core/codebases'
import type { CodebaseMember, CodebaseRoot } from '@solus/contracts/codebases'
import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import type { DispatchCodebaseMember, StatusCardStepStatus, StatusCardSubstep } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import { getInstallationId } from '../../admission/auth'
import { codebasesFor } from '../../data/codebases/codebases'
import { membersOf } from '../../files/codebase-members'
import { createLogger } from '../../logger'
import type { CodebaseCopyRun, PrepareDispatchCheckout } from './dispatch-repository'

const log = createLogger('SessionRuntime', 'dispatch-codebase.ts')

/** The row of a member that stays on its host. */
export const NO_REMOTE_DETAIL = 'No remote to copy from. It stays on its host.'

/** The note of a member that this host has already. */
export const ON_THIS_HOST_NOTE = 'on this host'

/** The name of a repository from its clone URL: what `git clone` names its folder. */
function repositoryNameOf(cloneUrl: string): string {
  return basename(cloneUrl.replace(/\/+$/, '')).replace(/\.git$/i, '') || cloneUrl
}

/**
 * The copy of a Run on send's codebase on this host (docs/plans/run-on-codebases.md):
 * the working repository, when the send copies it too, then each other member.
 * Each one is a sub-step of the setup card's `repository` step. The working
 * repository's copy is the run's own setup and fails it; a different member
 * that cannot be copied gets a warning, and the session starts without it.
 */
export class DispatchCodebaseCopy {
  /** The working repository first when the send copies it, then the members, in the order of the send. */
  readonly substeps: StatusCardSubstep[]
  /** The folders on this host that the run's codebase gets as roots. */
  private readonly roots: { path: string; name: string }[] = []
  /** The index of the first member's sub-step. */
  private readonly firstMember: number
  /** The Git members that the codebase has on this host, read one time. */
  private present: Promise<CodebaseMember[]> | null = null

  /** `workingCloneUrl`: the working repository that the send copies, or null when this host has it. */
  constructor(
    workingCloneUrl: string | null,
    private readonly members: readonly DispatchCodebaseMember[],
    private readonly now: () => number = Date.now,
  ) {
    const working: StatusCardSubstep[] = workingCloneUrl
      ? [{ id: `0:${workingCloneUrl}`, label: repositoryNameOf(workingCloneUrl), status: 'pending' }]
      : []
    this.firstMember = working.length
    this.substeps = [
      ...working,
      ...members.map((member, index): StatusCardSubstep => ({ id: `${index + 1}:${member.name}`, label: member.name, status: 'pending' })),
    ]
  }

  /**
   * True when a member needs a copy: it has a remote, and the codebase has no
   * folder of its repository on this host. A send into a folder that this host
   * has shows its setup step only then.
   */
  async needsCopy(codebaseId: string | null, actor: Actor): Promise<boolean> {
    const present = await this.membersOnThisHost(codebaseId, actor)
    return this.members.some((member) => member.repository && !isPresent(present, member.repository.cloneUrl))
  }

  /** The sub-steps for the card: copies, as a later change must not reach a card that was published. */
  snapshot(): StatusCardSubstep[] {
    return this.substeps.map((substep) => ({ ...substep }))
  }

  /** The working repository's copy starts. */
  startWorking(): void {
    this.set(0, 'active')
  }

  /** The working repository is ready at `path`. */
  finishWorking(path: string, status: 'done' | 'error', detail?: string): void {
    this.set(0, status, detail)
    if (status === 'done') this.roots.push({ path, name: this.substeps[0]?.label ?? '' })
  }

  /** The run works in a repository that this host had: it is a folder of the codebase here too. */
  keepWorking(path: string): void {
    this.roots.push({ path, name: basename(path) })
  }

  /**
   * Copy each member that this host does not have, one at a time. A member
   * that the codebase has on this host already is used as it is. `onChange`
   * publishes the card after each change. A stop of the run ends the copy
   * with its reason.
   */
  async copyMembers(options: {
    sessionId: string
    codebaseId: string | null
    prepare: PrepareDispatchCheckout
    run: CodebaseCopyRun
    actor: Actor
    signal: AbortSignal
    onOutput: (line: string) => void
    onChange: () => void
  }): Promise<void> {
    const { sessionId, prepare, run, actor, signal, onOutput, onChange } = options
    const present = await this.membersOnThisHost(options.codebaseId, actor)
    for (const [offset, member] of this.members.entries()) {
      const index = this.firstMember + offset
      const repository = member.repository
      if (!repository) {
        this.set(index, 'warning', NO_REMOTE_DETAIL)
        onChange()
        continue
      }
      if (isPresent(present, repository.cloneUrl)) {
        this.set(index, 'skipped', ON_THIS_HOST_NOTE)
        onChange()
        continue
      }
      this.set(index, 'active')
      onChange()
      onOutput(`Copying ${member.name} from ${repository.cloneUrl}`)
      try {
        const path = await prepare(repository, { principal: actor.principal, deviceId: run.deviceId }, {
          signal,
          onOutput: (line, isProgress) => { if (!isProgress) onOutput(line) },
        }, 'repository')
        this.roots.push({ path, name: member.name })
        this.set(index, 'done')
        log.info('codebase_member_copied', { sessionId, member: member.name, path })
      } catch (error) {
        if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Interrupted')
        const message = error instanceof Error ? error.message : String(error)
        onOutput(message)
        this.set(index, 'warning', `Copy failed: ${message}`)
        log.warn('codebase_member_copy_failed', { sessionId, member: member.name, error: message })
      }
      onChange()
    }
  }

  /**
   * Add each copy that this host made, and the repository that the run works
   * in, as a root of the run's codebase, with the member's name. The copy gets
   * a newer `updatedAt`, so each host and client takes it. A folder that is a
   * root already, or that a root covers, is left as it is. Nothing is saved
   * when this host has no copy of the codebase, or when the codebase is full.
   */
  async addRoots(sessionId: string, codebaseId: string | null, actor: Actor): Promise<void> {
    if (!codebaseId || this.roots.length === 0) return
    try {
      const codebase = await codebasesFor(actor).get(codebaseId)
      if (!codebase || codebase.deletedAt !== null) {
        log.info('codebase_copy_roots_skipped', { sessionId, codebaseId, reason: 'no_codebase_on_host' })
        return
      }
      const installationId = getInstallationId()
      const roots: CodebaseRoot[] = [...codebase.roots]
      for (const { path, name } of this.roots) {
        const root: CodebaseRoot = { installationId, path, name }
        const refusal = rootRefusal(roots, root)
        if (refusal === 'limit') log.warn('codebase_copy_root_refused', { sessionId, codebaseId, path, reason: refusal })
        if (!refusal) roots.push(root)
      }
      if (roots.length === codebase.roots.length) return
      await codebasesFor(actor).save({ ...codebase, roots, updatedAt: nextUpdatedAt(codebase, this.now()) })
      log.info('codebase_copy_roots_added', { sessionId, codebaseId, count: roots.length - codebase.roots.length })
    } catch (error) {
      log.warn('codebase_copy_roots_failed', { sessionId, codebaseId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  /** The Git members that the run's codebase has on this host, before this copy. */
  private membersOnThisHost(codebaseId: string | null, actor: Actor): Promise<CodebaseMember[]> {
    this.present ??= readMembersOnThisHost(codebaseId, actor)
    return this.present
  }

  private set(index: number, status: StatusCardStepStatus, detail?: string): void {
    const substep = this.substeps[index]
    if (!substep) return
    const at = this.now()
    substep.status = status
    // A member that did no work (no remote, on this host) has no times.
    if (status === 'active') substep.startedAt ??= at
    else if (status !== 'pending' && substep.startedAt !== undefined) substep.endedAt = at
    if (detail) substep.detail = detail
  }
}

async function readMembersOnThisHost(codebaseId: string | null, actor: Actor): Promise<CodebaseMember[]> {
  if (!codebaseId) return []
  const codebase = await codebasesFor(actor).get(codebaseId).catch(() => null)
  if (!codebase || codebase.deletedAt !== null) return []
  const members = await membersOf(codebase, getInstallationId()).catch(() => [])
  return members.filter((member) => member.state === 'git' && member.repositoryKey)
}

/** The codebase has a folder of this repository on this host. */
function isPresent(present: readonly CodebaseMember[], cloneUrl: string): boolean {
  const key = repositoryKeyFromRemoteUrl(cloneUrl)
  return !!key && present.some((member) => member.repositoryKey === key)
}
