import { z } from 'zod'
import {
  sharedProjectSchema,
  type ProjectTeam,
  type SharedProject,
  type SharedProjectDirectory,
  type SharedProjectDraft,
  type SharedProjectSaveResult,
} from '@solus/contracts/shared-projects'
import { uplinkErrorBodySchema } from '@solus/contracts/uplink'
import { forgetSharedProjectCopies, keepSharedProjectCopies } from '../../data/shared-projects/copies'
import type { AccountReads } from '../../connection-credentials/account-reads'
import type { DelegationScope } from '../delegations'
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
  reads: Pick<AccountReads, 'fetch'>
  owner: () => SharedProjectOwner | null
  scopeFor: (reader: SharedProjectReader) => DelegationScope | null
  now: () => number
}

interface HeldDirectory {
  projects: SharedProject[]
  teams: ProjectTeam[]
  readAt: number | null
  error: string | null
}

type CloudAnswer<T> = { ok: true; value: T } | { ok: false; status: number | null; body: unknown; text: string }

const projectListSchema = z.object({
  projects: z.array(sharedProjectSchema),
  teams: z.array(z.object({ id: z.string().min(1), name: z.string(), isMember: z.boolean() })),
})
const conflictSchema = z.object({ error: z.literal('project_conflict'), current: sharedProjectSchema })

export const SIGNED_OUT_DIRECTORY: SharedProjectDirectory = { organizationId: null, projects: [], teams: [], readAt: null, error: null }

const keyOf = (reader: SharedProjectReader): string => `${reader.userId}\0${reader.organizationId}`
const projectsPath = (organizationId: string): string => `/v1/orgs/${encodeURIComponent(organizationId)}/projects`
const projectPath = (organizationId: string, projectId: string): string => `${projectsPath(organizationId)}/${encodeURIComponent(projectId)}`

function refusalText(status: number, code: string | null, message: string | null): string {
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
      return `Solus Cloud refused the project${message ? `: ${message}` : ''}.`
    case 'unauthorized':
      return 'Sign in again to see the projects of your organization.'
    default:
      return `Solus Cloud refused the request (${code ?? `HTTP ${status}`}).`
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
    const answer = await this.request(signedIn, projectsPath(signedIn.organizationId), sharedProjectSchema, { method: 'POST', body: draft })
    if (!answer.ok) throw new SharedProjectRefused(answer.text)
    this.hold(signedIn, answer.value)
    return answer.value
  }

  async update(reader: SharedProjectReader | null, projectId: string, expectedRevision: number, draft: SharedProjectDraft): Promise<SharedProjectSaveResult> {
    const signedIn = this.requireReader(reader)
    const answer = await this.request(signedIn, projectPath(signedIn.organizationId, projectId), sharedProjectSchema, { method: 'PATCH', body: { expectedRevision, draft } })
    if (answer.ok) {
      this.hold(signedIn, answer.value)
      return { kind: 'saved', project: answer.value }
    }
    const conflict = answer.status === 409 ? conflictSchema.safeParse(answer.body) : null
    if (!conflict?.success) throw new SharedProjectRefused(answer.text)
    this.hold(signedIn, conflict.data.current)
    return { kind: 'conflict', current: conflict.data.current }
  }

  async remove(reader: SharedProjectReader | null, projectId: string): Promise<void> {
    const signedIn = this.requireReader(reader)
    const answer = await this.request(signedIn, projectPath(signedIn.organizationId, projectId), z.null(), { method: 'DELETE' })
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
    const answer = await this.request(reader, projectsPath(reader.organizationId), projectListSchema)
    if (!answer.ok) {
      log.info('shared_projects_read_failed', { organizationId: reader.organizationId, status: answer.status, error: answer.text })
      const kept: HeldDirectory = { projects: before?.projects ?? [], teams: before?.teams ?? [], readAt: before?.readAt ?? null, error: answer.text }
      this.held.set(key, kept)
      return kept
    }
    const next: HeldDirectory = { projects: answer.value.projects, teams: answer.value.teams, readAt: this.deps.now(), error: null }
    this.held.set(key, next)
    const seen = new Set(next.projects.map((project) => project.id))
    const stillHeld = new Set([...this.held.values()].flatMap((directory) => directory.projects.map((project) => project.id)))
    keepSharedProjectCopies(next.projects)
    forgetSharedProjectCopies((before?.projects ?? []).map((project) => project.id).filter((id) => !seen.has(id) && !stillHeld.has(id)))
    return next
  }

  private async request<T>(
    reader: SharedProjectReader,
    path: string,
    schema: z.ZodType<T>,
    init: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {},
  ): Promise<CloudAnswer<T>> {
    const request: RequestInit = { method: init.method ?? 'GET' }
    if (init.body !== undefined) {
      request.body = JSON.stringify(init.body)
      request.headers = { 'content-type': 'application/json' }
    }
    const response = await this.deps.reads.fetch(reader.userId, this.deps.scopeFor(reader), path, request)
    if (!(response instanceof Response)) {
      const text = response.refused === 'NOT_LINKED'
        ? 'This host is not linked to Solus Cloud.'
        : response.refused === 'NO_DELEGATION'
          ? 'This host cannot read your projects right now. Sign in again.'
          : 'Solus Cloud is unreachable. Try again later.'
      return { ok: false, status: null, body: null, text }
    }
    const body: unknown = response.status === 204 ? null : await response.json().catch(() => null)
    if (!response.ok) {
      const refusal = uplinkErrorBodySchema.safeParse(body)
      return { ok: false, status: response.status, body, text: refusalText(response.status, refusal.success ? refusal.data.error : null, refusal.success ? refusal.data.message ?? null : null) }
    }
    const parsed = schema.safeParse(body)
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, status: response.status, body, text: 'Solus Cloud gave an answer that this host cannot read. Update Solus, then try again.' }
  }
}
