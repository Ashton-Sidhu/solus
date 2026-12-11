import type {
  ProjectTeam,
  SharedProject,
  SharedProjectDirectory,
  SharedProjectDraft,
  SharedProjectSaveResult,
} from '@solus/contracts/shared-projects'
import type { ApiResult, SolusCloudApi } from '@solus/client-core/sdk/cloud-api'
import { forgetSharedProjectCopies, keepSharedProjectCopies } from '../../data/shared-projects/copies'
import type { AccountReads } from '../../connection-credentials/account-reads'
import { isHostOwner, type Principal } from '../../admission/principal'
import { createLogger } from '../../logger'

const log = createLogger('main', 'shared-projects')

export const SHARED_PROJECTS_MAX_AGE_MS = 60 * 60 * 1000

export interface SharedProjectReader {
  userId: string
  organizationId: string
}

export interface SharedProjectOwner {
  userId: string
  organizationIds: readonly string[]
}

export interface SharedProjectsDeps {
  reads: Pick<AccountReads, 'cloud'>
  owner: () => SharedProjectOwner | null
  now: () => number
}

interface HeldDirectory {
  projects: SharedProject[]
  teams: ProjectTeam[]
  readAt: number | null
  error: string | null
}

type CloudAnswer<T> = { ok: true; value: T } | { ok: false; status: number | null; text: string }

export const SIGNED_OUT_DIRECTORY: SharedProjectDirectory = { organizationId: null, projects: [], teams: [], readAt: null, error: null }

const UNREACHABLE = 'Solus Cloud is unreachable. Try again later.'

const keyOf = (reader: SharedProjectReader): string => `${reader.userId}\0${reader.organizationId}`

function refusalText(code: string, detail: string | null): string {
  switch (code) {
    case 'not_a_member':
      return 'You are not a member of this organization.'
    case 'outside_delegation':
      return 'This host acts for you only in a different organization.'
    case 'not_project_editor':
      return 'You cannot change this project. Its creator, its team, and the organization owners and admins can change it.'
    case 'project_not_found':
      return 'This project does not exist, or you cannot see it.'
    case 'invalid_request':
      return `Solus Cloud refused the project${detail ? `: ${detail.replace(/\.$/, '')}` : ''}.`
    case 'unauthenticated':
      return 'Sign in again to see the projects of your organization.'
    default:
      return `Solus Cloud refused the request (${code}).`
  }
}

export class SharedProjectRefused extends Error {}

export class SharedProjects {
  private readonly held = new Map<string, HeldDirectory>()
  private readonly readers = new Map<string, SharedProjectReader>()
  private readonly reading = new Map<string, Promise<HeldDirectory>>()

  constructor(private readonly deps: SharedProjectsDeps) {}

  readerFor(principal: Principal, organizationId: string): SharedProjectReader | null {
    if (principal.kind === 'org-member') {
      if (principal.organizationId !== organizationId) throw new SharedProjectRefused('On this host, you can see only the projects of your own organization.')
      return { userId: principal.userId, organizationId }
    }
    if (!isHostOwner(principal)) return null
    const owner = this.deps.owner()
    if (!owner) return null
    if (!owner.organizationIds.includes(organizationId)) throw new SharedProjectRefused('This host does not act for you in this organization.')
    return { userId: owner.userId, organizationId }
  }

  async directory(reader: SharedProjectReader | null, options: { refresh?: boolean } = {}): Promise<SharedProjectDirectory> {
    if (!reader) return SIGNED_OUT_DIRECTORY
    const held = this.held.get(keyOf(reader))
    const isFresh = held?.readAt != null && this.deps.now() - held.readAt < SHARED_PROJECTS_MAX_AGE_MS
    const directory = options.refresh || !isFresh ? await this.pull(reader) : held
    return { organizationId: reader.organizationId, ...directory, projects: [...directory.projects], teams: [...directory.teams] }
  }

  pull(reader: SharedProjectReader): Promise<HeldDirectory> {
    const key = keyOf(reader)
    const running = this.reading.get(key)
    if (running) return running
    const read = this.read(reader).finally(() => this.reading.delete(key))
    this.reading.set(key, read)
    return read
  }

  async create(reader: SharedProjectReader | null, draft: SharedProjectDraft): Promise<SharedProject> {
    const signedIn = this.requireReader(reader)
    const answer = await this.request(signedIn, (cloud) => cloud.createProject({ path: { organizationId: signedIn.organizationId }, body: draft }))
    if (!answer.ok) throw new SharedProjectRefused(answer.text)
    this.hold(signedIn, answer.value)
    return answer.value
  }

  async update(reader: SharedProjectReader | null, projectId: string, version: string, draft: SharedProjectDraft): Promise<SharedProjectSaveResult> {
    const signedIn = this.requireReader(reader)
    const path = { organizationId: signedIn.organizationId, projectId }
    const answer = await this.request(signedIn, (cloud) => cloud.updateProject({ path, version, body: draft }))
    if (answer.ok) {
      this.hold(signedIn, answer.value)
      return { kind: 'saved', project: answer.value }
    }
    if (answer.status !== 412) throw new SharedProjectRefused(answer.text)
    const current = await this.request(signedIn, (cloud) => cloud.getProject({ path }))
    if (!current.ok) throw new SharedProjectRefused(current.text)
    this.hold(signedIn, current.value)
    return { kind: 'conflict', current: current.value }
  }

  async remove(reader: SharedProjectReader | null, projectId: string): Promise<void> {
    const signedIn = this.requireReader(reader)
    const answer = await this.request(signedIn, (cloud) => cloud.deleteProject({ path: { organizationId: signedIn.organizationId, projectId } }))
    if (!answer.ok && answer.status !== 404) throw new SharedProjectRefused(answer.text)
    for (const directory of this.held.values()) directory.projects = directory.projects.filter((project) => project.id !== projectId)
    forgetSharedProjectCopies([projectId])
  }

  startPeriodic(intervalMs = SHARED_PROJECTS_MAX_AGE_MS): () => void {
    const sweep = (): void => {
      const readers = new Map(this.readers)
      const owner = this.deps.owner()
      const ownerReaders = owner ? owner.organizationIds.map((organizationId) => ({ userId: owner.userId, organizationId })) : []
      for (const reader of ownerReaders) readers.set(keyOf(reader), reader)
      for (const reader of readers.values()) {
        this.pull(reader).catch((error) => log.warn('shared_projects_pull_failed', { organizationId: reader.organizationId, error: error instanceof Error ? error.message : String(error) }))
      }
    }
    sweep()
    const timer = setInterval(sweep, intervalMs)
    timer.unref?.()
    return () => clearInterval(timer)
  }

  private requireReader(reader: SharedProjectReader | null): SharedProjectReader {
    if (!reader) throw new SharedProjectRefused('Sign in to an organization to share projects.')
    return reader
  }

  private hold(reader: SharedProjectReader, project: SharedProject): void {
    const directory = this.held.get(keyOf(reader))
    if (directory) {
      const index = directory.projects.findIndex((each) => each.id === project.id)
      if (index === -1) directory.projects.push(project)
      else directory.projects[index] = project
    }
    keepSharedProjectCopies([project])
  }

  private async read(reader: SharedProjectReader): Promise<HeldDirectory> {
    const key = keyOf(reader)
    this.readers.set(key, reader)
    const before = this.held.get(key)
    const path = { organizationId: reader.organizationId }
    const [answer, people] = await Promise.all([
      this.request(reader, (cloud) => cloud.listProjects({ path })),
      this.request(reader, (cloud) => cloud.getOrganizationDirectory({ path })),
    ])
    if (!answer.ok) {
      log.info('shared_projects_read_failed', { organizationId: reader.organizationId, status: answer.status, error: answer.text })
      const kept: HeldDirectory = { projects: before?.projects ?? [], teams: before?.teams ?? [], readAt: before?.readAt ?? null, error: answer.text }
      this.held.set(key, kept)
      return kept
    }
    const teams = people.ok
      ? people.value.teams.map(({ teamId, name, memberUserIds }) => ({ id: teamId, name, isMember: memberUserIds.includes(reader.userId) }))
      : before?.teams ?? []
    const next: HeldDirectory = { projects: answer.value.items, teams, readAt: this.deps.now(), error: null }
    this.held.set(key, next)
    const seen = new Set(next.projects.map((project) => project.id))
    const stillHeld = new Set([...this.held.values()].flatMap((directory) => directory.projects.map((project) => project.id)))
    keepSharedProjectCopies(next.projects)
    forgetSharedProjectCopies((before?.projects ?? []).map((project) => project.id).filter((id) => !seen.has(id) && !stillHeld.has(id)))
    return next
  }

  private async request<T>(reader: SharedProjectReader, send: (cloud: SolusCloudApi) => Promise<ApiResult<T>>): Promise<CloudAnswer<T>> {
    const cloud = await this.deps.reads.cloud(reader.userId, reader.organizationId)
    if ('refused' in cloud) {
      const text = cloud.refused === 'NOT_LINKED'
        ? 'This host is not linked to Solus Cloud.'
        : cloud.refused === 'NO_DELEGATION' ? 'This host cannot read your projects right now. Sign in again.' : UNREACHABLE
      return { ok: false, status: null, text }
    }
    const answer = await send(cloud)
    if (answer.kind === 'ok') return { ok: true, value: answer.value }
    if (answer.kind === 'problem') return { ok: false, status: answer.status, text: refusalText(answer.code, answer.detail) }
    return { ok: false, status: null, text: answer.kind === 'unreachable' ? UNREACHABLE : 'Solus Cloud gave an answer that this host cannot read. Update Solus, then try again.' }
  }
}
