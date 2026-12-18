import { createHash, randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { permissionsAllow } from '@solus/contracts/permissions'
import { canonicalPolicyJson } from '@solus/contracts/policy'
import { resolvesToPublicAddress } from '@solus/contracts/public-address'
import {
  DEFAULT_RUN_ISOLATION, runRepositoryKey, runRequestProblem, workspaceKind,
  type HostRun, type HostRunPage, type HostRunQuery, type HostRunRequest, type ReportedRunState, type RunWorkspace,
} from '@solus/contracts/service-runs'
import { DEFAULT_SERVICE_LIMITS } from '@solus/contracts/services'
import { permissionsFor, type ResourceAccess } from '../../admission/access-policy'
import { actorFor, ownerKeyOf, type Actor } from '../../admission/actor'
import { getHostId } from '../../admission/auth'
import type { WorkspaceRequestContext } from '../../admission/workspace-credentials'
import { SolusApiError } from '../../admission/workspace-error'
import { projectsFor } from '../../data/projects/projects'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import {
  countOpenPersonRuns, listPersonRuns, listServiceRuns, putPersonRun, putRunSession, readPersonRun, readPersonRunOfKey, readPersonRunSession,
  readRunSession, readServiceSession, savePersonRun, setServiceRunState,
} from '../../data/service-runs/service-run-store'
import { apiOrganization, requireResource, requireScope } from '../../data/workspace/context'
import { pageOf, readCursor } from '../../data/workspace/page'
import { withTx } from '../../db'
import { createLogger } from '../../logger'
import { createTokenBucketRateLimiter } from '../../transport/rate-limit'
import { keyOf } from '../projects/project-checkouts'
import type { SessionExchanges } from '../orchestration/session-exchanges'
import type { SessionRuntime } from '../session-runtime'
import { HostedRun, failedByRestart, type HostedInput, type HostedRunDeps } from './hosted-run'
import type { RunAdmission } from './run-admission'
import { RunFailure } from './run-failure'
import type { RunHost } from './run-host'

const log = createLogger('ServiceRuns', 'person-runs.ts')

export const PERSON_OPEN_RUNS_MAX = 10
const STARTS_PER_MINUTE = 60
const NO_WORKSPACE: RunWorkspace = { kind: 'none', projectId: null, repository: null, isolation: null }

export interface PersonRunsDeps {
  runtime: SessionRuntime
  exchanges: () => SessionExchanges
  admission: RunAdmission
  runs: RunHost
  resources: ResourceAccess
}

interface Caller {
  actor: Actor
  ownerKey: string
  organizationId: string
}

interface RunTarget {
  sessionId: string
  externalId: string | null
  isNew: boolean
}

interface RunPlace {
  input: HostedInput['workspace']
  summary: RunWorkspace
}

export class PersonRuns {
  private readonly starts = createTokenBucketRateLimiter(STARTS_PER_MINUTE, 60_000)
  private readonly sessionStarts = new Map<string, Promise<void>>()

  constructor(private readonly deps: PersonRunsDeps) {}

  recover(): void {
    for (const { runId, ownerKey } of listServiceRuns('accepted')) {
      if (ownerKey === null) continue
      log.info('person_run_interrupted_by_restart', { runId })
      this.recordEnd(runId, failedByRestart())
    }
  }

  async start(context: WorkspaceRequestContext, idempotencyKey: string, request: HostRunRequest): Promise<HostRun> {
    requireScope(context, 'runs:write')
    const caller = callerOf(context)
    const problem = runRequestProblem(request)
    if (problem) throw new SolusApiError(400, 'run_request_invalid', problem.detail)
    const requestHash = createHash('sha256').update(canonicalPolicyJson(JSON.stringify(request))).digest('hex')
    const repeated = this.repeatedRun(caller.ownerKey, idempotencyKey, requestHash)
    if (repeated) return repeated
    await checkToolAddresses(request)
    const target = await this.targetOf(context, caller, request)
    const place = target.isNew ? await placeOnHost(caller.actor, request.workspace) : continuationPlace(request.workspace, target.sessionId, caller.ownerKey)
    const again = this.repeatedRun(caller.ownerKey, idempotencyKey, requestHash)
    if (again) return again
    this.assertLimits(caller.ownerKey)
    const named = target.externalId === null ? null : readPersonRunSession(caller.ownerKey, target.externalId)
    const sessionId = named?.sessionId ?? target.sessionId
    const { instructions, onInputRequest, ...agent } = request.agent
    const maxDurationSeconds = request.limits.maxDurationSeconds ?? DEFAULT_SERVICE_LIMITS.maxDurationSeconds
    const input: HostedInput = {
      title: request.session.title ?? null,
      onBusy: request.session.onBusy,
      prompt: request.input.prompt,
      attachments: request.input.attachments,
      workspace: place.input,
      agent: { ...agent, instructions: instructions ?? null, onInputRequest },
      outputSchema: request.output?.schema ?? null,
      maxDurationSeconds,
    }
    const record: HostRun = {
      id: `run_${randomUUID().replaceAll('-', '')}`,
      status: 'starting',
      session: { id: sessionId, externalId: target.externalId, created: target.isNew && !named },
      hostId: getHostId(),
      workspace: place.summary,
      agent,
      limits: { maxDurationSeconds },
      metadata: request.metadata,
      createdAt: new Date().toISOString(),
      startedAt: null,
      endedAt: null,
      cancelRequested: false,
      inputRequest: null,
      result: null,
      error: null,
    }
    withTx(() => {
      if (target.externalId !== null && !named) {
        putRunSession({
          sessionId, installationId: null, serviceName: null, ownerKey: caller.ownerKey, externalId: target.externalId,
          instructions: null, checkouts: new Map(), repositories: [], createdAt: Date.now(),
        })
      }
      putPersonRun({ ownerKey: caller.ownerKey, idempotencyKey, requestHash }, record)
    })
    log.info('person_run_started', { runId: record.id, sessionId, isNewSession: record.session.created })
    const run = new HostedRun({
      runId: record.id, sessionId, organizationId: caller.organizationId, input,
      origin: { kind: 'person', ownerKey: caller.ownerKey, externalId: target.externalId },
    }, this.hostedRunDeps(record.id, sessionId))
    this.deps.runs.add(run)
    void this.host(run, caller, { env: request.env, mcpServers: request.tools.mcpServers }).catch((error) => {
      log.error('person_run_failed', { runId: record.id, sessionId, error: error instanceof Error ? error.message : String(error) })
      run.end(run.failureOf(error instanceof Error ? error : new Error(String(error))))
    })
    return record
  }

  get(context: WorkspaceRequestContext, runId: string): HostRun {
    requireScope(context, 'runs:read')
    return ownRun(callerOf(context), runId)
  }

  list(context: WorkspaceRequestContext, { limit, cursor, ...filters }: HostRunQuery): HostRunPage {
    requireScope(context, 'runs:read')
    const { ownerKey } = callerOf(context)
    const rows = listPersonRuns(ownerKey, filters, readCursor(cursor), limit + 1)
    return pageOf(rows, limit, (run) => ({ time: Date.parse(run.createdAt), id: run.id }))
  }

  cancel(context: WorkspaceRequestContext, runId: string): HostRun {
    requireScope(context, 'runs:write')
    const record = ownRun(callerOf(context), runId)
    if (record.endedAt !== null) return record
    if (!record.cancelRequested) savePersonRun({ ...record, cancelRequested: true })
    log.info('person_run_cancel_requested', { runId })
    this.deps.runs.stop(runId)
    return readPersonRun(runId) ?? record
  }

  private repeatedRun(ownerKey: string, idempotencyKey: string, requestHash: string): HostRun | null {
    const held = readPersonRunOfKey(ownerKey, idempotencyKey)
    if (held && held.requestHash !== requestHash) throw new SolusApiError(409, 'idempotency_conflict', 'This key was used with different input.')
    return held?.run ?? null
  }

  private assertLimits(ownerKey: string): void {
    if (this.deps.runs.capacity() === 0) throw new SolusApiError(429, 'run_limit_reached', 'This host has as many open runs as it can take.', 60)
    const open = countOpenPersonRuns(ownerKey)
    if (open >= PERSON_OPEN_RUNS_MAX) throw new SolusApiError(429, 'run_limit_reached', `You have ${open} open runs on this host. The maximum is ${PERSON_OPEN_RUNS_MAX}.`, 60)
    if (!this.starts.allow(ownerKey)) throw new SolusApiError(429, 'rate_limited', `Start at most ${STARTS_PER_MINUTE} runs each minute.`, 60)
  }

  private async targetOf(context: WorkspaceRequestContext, { actor, ownerKey }: Caller, { session }: HostRunRequest): Promise<RunTarget> {
    const named = session.externalId === undefined ? null : readPersonRunSession(ownerKey, session.externalId)
    const sessionId = session.id ?? named?.sessionId
    const mayStart = (): void => {
      if (!permissionsAllow(permissionsFor(actor.principal), 'host.sessions.start')) throw new SolusApiError(403, 'forbidden', 'You cannot start sessions on this host.')
    }
    if (!sessionId) {
      mayStart()
      return { sessionId: randomUUID(), externalId: session.externalId ?? null, isNew: true }
    }
    if (readServiceSession(sessionId)) throw new SolusApiError(409, 'run_session_conflict', 'A service started this session. Continue it through Solus Cloud.')
    if (named && !resolveSessionLineageById(sessionId)?.active.providerSessionId) {
      mayStart()
      return { sessionId, externalId: named.externalId, isNew: true }
    }
    await requireResource(this.deps.resources, context, { kind: 'session', id: sessionId }, 'drive.prompt').catch((error) => {
      throw error instanceof SolusApiError ? new SolusApiError(404, 'run_session_not_found', 'You cannot send prompts to a session with this id on this host.') : error
    })
    const saved = named ?? readRunSession(sessionId)
    return { sessionId, externalId: saved?.ownerKey === ownerKey ? saved.externalId : null, isNew: false }
  }

  private async host(run: HostedRun, { actor, organizationId }: Caller, credentials: { env: HostRunRequest['env']; mcpServers: HostRunRequest['tools']['mcpServers'] }): Promise<void> {
    const { runId, sessionId, input } = run.request
    const before = this.sessionStarts.get(sessionId)
    let release = (): void => {}
    const started = new Promise<void>((resolve) => { release = resolve })
    this.sessionStarts.set(sessionId, started)
    try {
      await before
      const admitted = await this.deps.admission.admitPerson({ runId, actor, organizationId, sessionId, input, credentials })
        .catch((error) => run.failureOf(error instanceof Error ? error : new Error(String(error))))
      if (this.deps.runtime.isShuttingDown) return
      if (run.signal.aborted) return run.end(null)
      if (admitted instanceof RunFailure) return run.end(admitted)
      this.update(runId, (record) => record.session.created === admitted.isNew ? record : { ...record, session: { ...record.session, created: admitted.isNew } })
      await this.deps.runs.begin(run, admitted)
    } finally {
      release()
      if (this.sessionStarts.get(sessionId) === started) this.sessionStarts.delete(sessionId)
    }
  }

  private hostedRunDeps(runId: string, sessionId: string): HostedRunDeps {
    return {
      runtime: this.deps.runtime,
      exchanges: this.deps.exchanges,
      report: (state) => this.update(runId, (record) => takeState(record, state, new Date().toISOString())),
      ended: (state) => {
        log.info('person_run_ended', { runId, sessionId, status: state.status, code: state.status === 'failed' ? state.error.code : null })
        this.recordEnd(runId, state)
        this.deps.runs.release(runId, sessionId)
      },
    }
  }

  private update(runId: string, change: (record: HostRun) => HostRun): void {
    const record = readPersonRun(runId)
    if (record && record.endedAt === null) savePersonRun(change(record))
  }

  private recordEnd(runId: string, state: ReportedRunState): void {
    withTx(() => {
      this.update(runId, (record) => takeState(record, state, new Date().toISOString()))
      setServiceRunState(runId, 'ended')
    })
  }
}

function callerOf(context: WorkspaceRequestContext): Caller {
  const { principal } = context
  const actor = actorFor(principal)
  const ownerKey = ownerKeyOf(actor)
  const isPerson = principal.kind === 'owner' || principal.kind === 'org-member'
  if (!isPerson || !ownerKey || context.delegation || context.actingAgent) throw new SolusApiError(403, 'forbidden', 'Only a person starts and reads runs on a host.')
  return { actor, ownerKey, organizationId: apiOrganization(context) }
}

function ownRun({ ownerKey }: Caller, runId: string): HostRun {
  const record = readPersonRun(runId, ownerKey)
  if (!record) throw new SolusApiError(404, 'not_found', 'Resource not found.')
  return record
}

async function checkToolAddresses({ tools }: HostRunRequest): Promise<void> {
  for (const { name, url } of tools.mcpServers) {
    if (!await resolvesToPublicAddress(new URL(url).hostname)) {
      throw new SolusApiError(400, 'run_request_invalid', `The address of the MCP server ${name} is not on the public internet.`)
    }
  }
}

async function placeOnHost(actor: Actor, workspace: HostRunRequest['workspace']): Promise<RunPlace> {
  const kind = workspaceKind(workspace)
  if (!workspace || kind === 'none') return { input: { kind: 'none', projectId: null, repositories: [], isolation: null }, summary: NO_WORKSPACE }
  const { projectId, repository, isolation = DEFAULT_RUN_ISOLATION } = workspace
  const repositoryKey = repository === undefined ? null : keyOf(runRepositoryKey(repository) ?? repository)
  const hostId = getHostId()
  const projects = (await projectsFor(actor).list()).flatMap((project) => {
    const roots = project.roots.flatMap((root) => root.hostId === hostId && root.repositoryKey ? [{ ...root, repositoryKey: root.repositoryKey }] : [])
    const isNamed = projectId === undefined || project.id === projectId || project.details?.sharedProjectId === projectId
    return isNamed && (repositoryKey === null || roots.some((root) => keyOf(root.repositoryKey) === repositoryKey)) ? [{ project, roots }] : []
  })
  const [found, other] = projects
  if (!found) throw new SolusApiError(404, 'project_not_found', 'You have no such project with repositories on this host.')
  if (other) throw new SolusApiError(409, 'project_ambiguous', 'More than one of your projects on this host has this repository. Send `workspace.projectId`.')
  const { project } = found
  const roots = found.roots.filter((root) => kind === 'project' || keyOf(root.repositoryKey) === repositoryKey)
  const refs = new Map(workspace.checkouts?.map((checkout) => [keyOf(runRepositoryKey(checkout.repository) ?? checkout.repository), checkout.ref]))
  const unknown = [...refs.keys()].find((key) => !roots.some((root) => keyOf(root.repositoryKey) === key))
  if (unknown) throw new SolusApiError(400, 'run_request_invalid', `The workspace of this run does not have the repository ${unknown}.`)
  const repositories = roots.map((root) => ({
    repositoryKey: root.repositoryKey,
    name: root.name || basename(root.path),
    defaultBranch: project.details?.repositories?.find((each) => keyOf(each.repositoryKey) === keyOf(root.repositoryKey))?.defaultBranch ?? null,
    ref: workspace.ref ?? refs.get(keyOf(root.repositoryKey)) ?? null,
  }))
  return { input: { kind, projectId: project.id, repositories, isolation }, summary: { kind, projectId: project.id, repository: repositoryKey, isolation } }
}

function continuationPlace(workspace: HostRunRequest['workspace'], sessionId: string, ownerKey: string): RunPlace {
  if (workspace && (workspace.kind !== undefined || workspace.projectId !== undefined || workspace.isolation !== undefined || (workspace.repository !== undefined && workspace.ref === undefined))) {
    throw new SolusApiError(400, 'run_request_invalid', 'A run that continues a session takes only `workspace.ref` with `workspace.repository`, or `workspace.checkouts`.')
  }
  const refs = workspace?.ref && workspace.repository ? [{ repository: workspace.repository, ref: workspace.ref }] : workspace?.checkouts ?? []
  const repositories = refs.map(({ repository, ref }) => ({ repositoryKey: runRepositoryKey(repository) ?? repository, name: repository, defaultBranch: null, ref }))
  const summary = listPersonRuns(ownerKey, { sessionId }, undefined, 1)[0]?.workspace ?? NO_WORKSPACE
  return { input: { kind: summary.kind, projectId: null, repositories, isolation: repositories.length > 0 ? 'worktree' : null }, summary }
}

function takeState(record: HostRun, state: ReportedRunState, at: string): HostRun {
  const startedAt = record.startedAt ?? at
  switch (state.status) {
    case 'starting': return record
    case 'queued': return record.status === 'starting' ? { ...record, status: 'queued', inputRequest: null } : record
    case 'running':
    case 'rate_limited': return { ...record, status: state.status, inputRequest: null, startedAt }
    case 'waiting_for_input': return { ...record, status: 'waiting_for_input', inputRequest: state.inputRequest, startedAt }
    case 'completed': return { ...record, status: 'completed', startedAt, endedAt: at, inputRequest: null, result: state.result }
    case 'failed': return { ...record, status: 'failed', endedAt: at, inputRequest: null, result: state.result, error: state.error }
    case 'cancelled': return { ...record, status: 'cancelled', endedAt: at, inputRequest: null }
  }
}
