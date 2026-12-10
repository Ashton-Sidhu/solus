import { basename } from 'node:path'
import { nextUpdatedAt, rootRefusal } from '@solus/client-core/projects'
import { sameRepository } from '@solus/client-core/project-folders'
import type { ProjectMemberFolder, ProjectRoot } from '@solus/contracts/projects'
import { repositoryKeyFromRemoteUrl } from '@solus/contracts/repository-key'
import type { DispatchMemberFolder, StatusCardStepStatus, StatusCardSubstep } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import { getHostId } from '../../admission/auth'
import { projectsFor } from '../../data/projects/projects'
import { folderStateOf, membersOf } from '../../files/project-members'
import { resolveRepositoryKey } from '../../git/git-helpers'
import { createLogger } from '../../logger'
import { progressPercent, progressThrottle, type ProjectCopyRun, type PrepareDispatchCheckout } from './dispatch-repository'

const log = createLogger('SessionRuntime', 'dispatch-project.ts')

export const NO_REMOTE_DETAIL = 'No remote to copy from. It stays on its host.'

export const ON_THIS_HOST_NOTE = 'on this host'

function repositoryNameOf(cloneUrl: string): string {
  return basename(cloneUrl.replace(/\/+$/, '')).replace(/\.git$/i, '') || cloneUrl
}

export class DispatchProjectCopy {
  readonly substeps: StatusCardSubstep[]
  private readonly checkouts: { path: string; name: string }[] = []
  private readonly firstMember: number
  private present: Promise<ProjectMemberFolder[]> | null = null

  constructor(
    workingCloneUrl: string | null,
    private readonly members: readonly DispatchMemberFolder[],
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

  async needsCopy(projectId: string | null, actor: Actor): Promise<boolean> {
    const present = await this.membersOnThisHost(projectId, actor)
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
    if (status === 'done') this.checkouts.push({ path, name: this.substeps[0]?.label ?? '' })
  }

  keepWorking(path: string): void {
    this.checkouts.push({ path, name: basename(path) })
  }

  async copyMembers(options: {
    sessionId: string
    projectId: string | null
    prepare: PrepareDispatchCheckout
    run: ProjectCopyRun
    actor: Actor
    signal: AbortSignal
    onOutput: (line: string) => void
    onChange: () => void
  }): Promise<void> {
    const { sessionId, prepare, run, actor, signal, onOutput, onChange } = options
    const present = await this.membersOnThisHost(options.projectId, actor)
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
        this.checkouts.push({ path, name: member.name })
        this.set(index, 'done')
        log.info('project_member_copied', { sessionId, member: member.name, path })
      } catch (error) {
        if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Interrupted')
        const message = error instanceof Error ? error.message : String(error)
        onOutput(message)
        this.set(index, 'warning', `Copy failed: ${message}`)
        log.warn('project_member_copy_failed', { sessionId, member: member.name, error: message })
      }
      onChange()
    }
  }

  async saveCheckouts(sessionId: string, projectId: string | null, actor: Actor): Promise<void> {
    if (!projectId || this.checkouts.length === 0) return
    try {
      const project = await projectsFor(actor).get(projectId)
      if (!project || project.deletedAt !== null) {
        log.info('project_copy_checkouts_skipped', { sessionId, projectId, reason: 'no_project_on_host' })
        return
      }
      const hostId = getHostId()
      const roots: ProjectRoot[] = [...project.roots]
      let savedCount = 0
      for (const { path, name } of this.checkouts) {
        const repositoryKey = await resolveRepositoryKey(path)
        if (!repositoryKey) continue
        const index = roots.findIndex((held) => held.hostId === hostId && held.repositoryKey && sameRepository(held.repositoryKey, repositoryKey))
        if (index !== -1) {
          if (await folderStateOf(roots[index].path) !== 'missing') continue
          roots.splice(index, 1)
        }
        const root: ProjectRoot = { hostId, path, name, repositoryKey }
        const refusal = rootRefusal(roots, root)
        if (refusal === 'limit') log.warn('project_copy_checkout_refused', { sessionId, projectId, path, reason: refusal })
        if (refusal) continue
        roots.push(root)
        savedCount++
      }
      if (savedCount === 0) return
      await projectsFor(actor).save({ ...project, roots, updatedAt: nextUpdatedAt(project, this.now()) })
      log.info('project_copy_checkouts_saved', { sessionId, projectId, count: savedCount })
    } catch (error) {
      log.warn('project_copy_checkouts_failed', { sessionId, projectId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private membersOnThisHost(projectId: string | null, actor: Actor): Promise<ProjectMemberFolder[]> {
    this.present ??= readMembersOnThisHost(projectId, actor)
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

async function readMembersOnThisHost(projectId: string | null, actor: Actor): Promise<ProjectMemberFolder[]> {
  if (!projectId) return []
  const project = await projectsFor(actor).get(projectId).catch(() => null)
  if (!project || project.deletedAt !== null) return []
  const members = await membersOf(project, getHostId()).catch(() => [])
  return members.filter((member) => member.state === 'git' && member.repositoryKey)
}

function isPresent(present: readonly ProjectMemberFolder[], cloneUrl: string): boolean {
  const key = repositoryKeyFromRemoteUrl(cloneUrl)
  return !!key && present.some((member) => member.repositoryKey === key)
}
