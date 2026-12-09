import { basename } from 'node:path'
import { nextUpdatedAt, rootRefusal } from '@solus/client-core/codebases'
import type { CodebaseMember, CodebaseRoot } from '@solus/contracts/codebases'
import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import type { DispatchCodebaseMember, StatusCardStepStatus, StatusCardSubstep } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import { getHostId } from '../../admission/auth'
import { codebasesFor } from '../../data/codebases/codebases'
import { membersOf } from '../../files/codebase-members'
import { createLogger } from '../../logger'
import { progressPercent, progressThrottle, type CodebaseCopyRun, type PrepareDispatchCheckout } from './dispatch-repository'

const log = createLogger('SessionRuntime', 'dispatch-codebase.ts')

export const NO_REMOTE_DETAIL = 'No remote to copy from. It stays on its host.'

export const ON_THIS_HOST_NOTE = 'on this host'

function repositoryNameOf(cloneUrl: string): string {
  return basename(cloneUrl.replace(/\/+$/, '')).replace(/\.git$/i, '') || cloneUrl
}

export class DispatchCodebaseCopy {
  readonly substeps: StatusCardSubstep[]
  private readonly roots: { path: string; name: string }[] = []
  private readonly firstMember: number
  private present: Promise<CodebaseMember[]> | null = null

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

  async needsCopy(codebaseId: string | null, actor: Actor): Promise<boolean> {
    const present = await this.membersOnThisHost(codebaseId, actor)
    return this.members.some((member) => member.repository && !isPresent(present, member.repository.cloneUrl))
  }

  snapshot(): StatusCardSubstep[] {
    return this.substeps.map((substep) => ({ ...substep }))
  }

  startWorking(): void {
    this.set(0, 'active')
  }

  progressWorking(line: string): void {
    this.setPercent(0, line)
  }

  finishWorking(path: string, status: 'done' | 'error', detail?: string): void {
    this.set(0, status, detail)
    if (status === 'done') this.roots.push({ path, name: this.substeps[0]?.label ?? '' })
  }

  keepWorking(path: string): void {
    this.roots.push({ path, name: basename(path) })
  }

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
      const mayPublish = progressThrottle(250, this.now)
      try {
        const path = await prepare(repository, { principal: actor.principal, deviceId: run.deviceId }, {
          signal,
          onOutput: (line, isProgress) => {
            if (!isProgress) return onOutput(line)
            if (this.setPercent(index, line) && mayPublish()) onChange()
          },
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

  async addRoots(sessionId: string, codebaseId: string | null, actor: Actor): Promise<void> {
    if (!codebaseId || this.roots.length === 0) return
    try {
      const codebase = await codebasesFor(actor).get(codebaseId)
      if (!codebase || codebase.deletedAt !== null) {
        log.info('codebase_copy_roots_skipped', { sessionId, codebaseId, reason: 'no_codebase_on_host' })
        return
      }
      const hostId = getHostId()
      const roots: CodebaseRoot[] = [...codebase.roots]
      for (const { path, name } of this.roots) {
        const root: CodebaseRoot = { hostId, path, name }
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

  private membersOnThisHost(codebaseId: string | null, actor: Actor): Promise<CodebaseMember[]> {
    this.present ??= readMembersOnThisHost(codebaseId, actor)
    return this.present
  }

  private setPercent(index: number, line: string): boolean {
    const substep = this.substeps[index]
    const percent = progressPercent(line)
    if (substep?.status !== 'active' || percent === null || substep.percent === percent) return false
    substep.percent = percent
    return true
  }

  private set(index: number, status: StatusCardStepStatus, detail?: string): void {
    const substep = this.substeps[index]
    if (!substep) return
    const at = this.now()
    substep.status = status
    if (status !== 'active') delete substep.percent
    if (status === 'active') substep.startedAt ??= at
    else if (status !== 'pending' && substep.startedAt !== undefined) substep.endedAt = at
    if (detail) substep.detail = detail
  }
}

async function readMembersOnThisHost(codebaseId: string | null, actor: Actor): Promise<CodebaseMember[]> {
  if (!codebaseId) return []
  const codebase = await codebasesFor(actor).get(codebaseId).catch(() => null)
  if (!codebase || codebase.deletedAt !== null) return []
  const members = await membersOf(codebase, getHostId()).catch(() => [])
  return members.filter((member) => member.state === 'git' && member.repositoryKey)
}

function isPresent(present: readonly CodebaseMember[], cloneUrl: string): boolean {
  const key = repositoryKeyFromRemoteUrl(cloneUrl)
  return !!key && present.some((member) => member.repositoryKey === key)
}
