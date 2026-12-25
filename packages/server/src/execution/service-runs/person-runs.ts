import { createHash, randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { permissionsAllow } from '@solus/contracts/permissions'
import { canonicalPolicyJson } from '@solus/contracts/policy'
import { resolvesToPublicAddress } from '@solus/contracts/public-address'
import {
  DEFAULT_RUN_ISOLATION, runRepositoryKey, runRequestProblem, workspaceKind,
  type HostRun, type HostRunPage, type HostRunQuery, type HostRunRequest, type RunWorkspace,
} from '@solus/contracts/service-runs'
import { DEFAULT_SERVICE_LIMITS } from '@solus/contracts/services'
import { permissionsFor, type ResourceAccess } from '../../admission/access-policy'
import { actorFor, ownerKeyOf, type Actor } from '../../admission/actor'
import { getHostId } from '../../admission/auth'
import type { WorkspaceRequestContext } from '../../admission/workspace-credentials'
import { SolusApiError } from '../../admission/workspace-error'
import { projectsFor } from '../../data/projects/projects'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { putRunSession, readPersonRunSession, readRunSession, readServiceSession } from '../../data/service-runs/service-run-store'
import { apiOrganization, requireResource, requireScope } from '../../data/workspace/context'
import { pageOf, readCursor } from '../../data/workspace/page'
import { withTx } from '../../db'
import { createLogger } from '../../logger'
import { createTokenBucketRateLimiter } from '../../transport/rate-limit'
import { keyOf } from '../projects/project-checkouts'
import { personRunSenderKey } from '../orchestration/exchange'
import type { SessionExchanges } from '../orchestration/session-exchanges'
import type { SessionRuntime } from '../session-runtime'
import { HostedRun, type HostedInput, type HostedRunDeps } from './hosted-run'
import type { RunAdmission } from './run-admission'
import { RunFailure } from './run-failure'
import type { RunHost } from './run-host'
import { isRunOf, runStateOf, type RunExchange } from './run-state'

const log = createLogger('ServiceRuns', 'person-runs.ts')

export const PERSON_OPEN_RUNS_MAX = 10
const STARTS_PER_MINUTE = 60
const NO_WORKSPACE: RunWorkspace = { kind: 'none', projectId: null, repository: null, isolation: null }
const STARTED: ReadonlySet<string> = new Set(['running', 'rate_limited', 'waiting_for_input'])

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
    const place = target.isNew ? await placeOnHost(caller.actor, request.workspace) : continuationPlace(request.workspace, this.latestWorkspace(caller.ownerKey, target.sessionId))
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
    const runId = `run_${randomUUID().replaceAll('-', '')}`
    const run = new HostedRun({
      runId, sessionId, organizationId: caller.organizationId, input,
      origin: { kind: 'person', ownerKey: caller.ownerKey, externalId: target.externalId },
    }, this.hostedRunDeps(runId, sessionId))
    withTx(() => {
      if (target.externalId !== null && !named) {
        putRunSession({
          sessionId, installationId: null, serviceName: null, ownerKey: caller.ownerKey, externalId: target.externalId,
          instructions: null, checkouts: new Map(), repositories: [],
        })
      }
      this.deps.runs.add(run, {
        kind: 'person', idempotencyKey, requestHash, externalId: target.externalId, sessionCreated: target.isNew && !named,
        asked: { workspace: place.summary, agent, limits: { maxDurationSeconds }, metadata: request.metadata }, cancelRequested: false,
      })
    })
    log.info('person_run_started', { runId, sessionId, isNewSession: target.isNew && !named })
    void this.host(run, caller, { env: request.env, mcpServers: request.tools.mcpServers }).catch((error) => {
      log.error('person_run_failed', { runId, sessionId, error: error instanceof Error ? error.message : String(error) })
      run.end(run.failureOf(error instanceof Error ? error : new Error(String(error))))
    })
    return hostRunOf(this.ownRun(caller.ownerKey, runId))
  }

  get(context: WorkspaceRequestContext, runId: string): HostRun {
    requireScope(context, 'runs:read')
    return hostRunOf(this.ownRun(callerOf(context).ownerKey, runId))
  }

  list(context: WorkspaceRequestContext, { limit, cursor, sessionId, externalId, status }: HostRunQuery): HostRunPage {
    requireScope(context, 'runs:read')
    const after = readCursor(cursor)
    const rows = this.runsOf(callerOf(context).ownerKey)
      .filter(({ targetSessionId, run, dispatchedAt, exchangeId }) => (sessionId === undefined || targetSessionId === sessionId)
        && (externalId === undefined || run.externalId === externalId)
        && (!after || dispatchedAt < after.time || (dispatchedAt === after.time && exchangeId < after.id)))
      .map(hostRunOf)
      .filter((run) => status === undefined || run.status === status)
    return pageOf(rows.slice(0, limit + 1), limit, (run) => ({ time: Date.parse(run.createdAt), id: run.id }))
  }

  cancel(context: WorkspaceRequestContext, runId: string): HostRun {
    requireScope(context, 'runs:write')
    const exchange = this.ownRun(callerOf(context).ownerKey, runId)
    if (exchange.run.endedAt !== undefined) return hostRunOf(exchange)
    this.deps.runs.change(runId, (draft) => {
      if (draft.run?.kind !== 'person' || draft.run.cancelRequested) return false
      draft.run = { ...draft.run, cancelRequested: true }
    })
    log.info('person_run_cancel_requested', { runId })
    this.deps.runs.stop(runId)
    return hostRunOf(exchange)
  }

  private runsOf(ownerKey: string): RunExchange<'person'>[] {
    const sender = personRunSenderKey(ownerKey)
    return this.deps.exchanges().runExchanges()
      .filter((exchange): exchange is RunExchange<'person'> => isRunOf('person', exchange) && exchange.senderSessionId === sender)
      .sort((a, b) => b.dispatchedAt - a.dispatchedAt || (a.exchangeId < b.exchangeId ? 1 : -1))
  }

  private ownRun(ownerKey: string, runId: string): RunExchange<'person'> {
    const exchange = this.deps.exchanges().runExchange(runId)
    if (!isRunOf('person', exchange) || exchange.senderSessionId !== personRunSenderKey(ownerKey)) throw new SolusApiError(404, 'not_found', 'Resource not found.')
    return exchange
  }

  private latestWorkspace(ownerKey: string, sessionId: string): RunWorkspace {
    return this.runsOf(ownerKey).find((exchange) => exchange.targetSessionId === sessionId)?.run.asked.workspace ?? NO_WORKSPACE
  }

  private repeatedRun(ownerKey: string, idempotencyKey: string, requestHash: string): HostRun | null {
    const held = this.runsOf(ownerKey).find((exchange) => exchange.run.idempotencyKey === idempotencyKey)
    if (held && held.run.requestHash !== requestHash) throw new SolusApiError(409, 'idempotency_conflict', 'This key was used with different input.')
    return held ? hostRunOf(held) : null
  }

  private assertLimits(ownerKey: string): void {
    if (this.deps.runs.capacity() === 0) throw new SolusApiError(429, 'run_limit_reached', 'This host has as many open runs as it can take.', 60)
    const open = this.runsOf(ownerKey).filter((exchange) => exchange.run.endedAt === undefined).length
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
      this.deps.runs.change(runId, (draft) => {
        if (draft.run?.kind !== 'person' || draft.run.sessionCreated === admitted.isNew) return false
        draft.run = { ...draft.run, sessionCreated: admitted.isNew }
      })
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
      changed: () => this.deps.runs.change(runId, (draft) => {
        if (!isRunOf('person', draft) || draft.run.startedAt !== undefined || !STARTED.has(runStateOf(draft).status)) return false
        draft.run = { ...draft.run, startedAt: Date.now() }
      }),
      ended: (state) => {
        log.info('person_run_ended', { runId, sessionId, status: state.status, code: state.status === 'failed' ? state.error.code : null })
        this.deps.runs.finish(runId, state)
        this.deps.runs.release(runId, sessionId)
      },
    }
  }
}

function hostRunOf(exchange: RunExchange<'person'>): HostRun {
  const { exchangeId, targetSessionId, dispatchedAt, run } = exchange
  const state = runStateOf(exchange)
  const startedAt = run.startedAt ?? (state.status === 'completed' ? run.endedAt : undefined)
  return {
    id: exchangeId,
    status: state.status,
    session: { id: targetSessionId, externalId: run.externalId, created: run.sessionCreated },
    hostId: getHostId(),
    ...run.asked,
    createdAt: new Date(dispatchedAt).toISOString(),
    startedAt: startedAt === undefined ? null : new Date(startedAt).toISOString(),
    endedAt: run.endedAt === undefined ? null : new Date(run.endedAt).toISOString(),
    cancelRequested: run.cancelRequested,
    inputRequest: state.status === 'waiting_for_input' ? state.inputRequest : null,
    result: state.status === 'completed' || state.status === 'failed' ? state.result : null,
    error: state.status === 'failed' ? state.error : null,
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

function continuationPlace(workspace: HostRunRequest['workspace'], summary: RunWorkspace): RunPlace {
  if (workspace && (workspace.kind !== undefined || workspace.projectId !== undefined || workspace.isolation !== undefined || (workspace.repository !== undefined && workspace.ref === undefined))) {
    throw new SolusApiError(400, 'run_request_invalid', 'A run that continues a session takes only `workspace.ref` with `workspace.repository`, or `workspace.checkouts`.')
  }
  const refs = workspace?.ref && workspace.repository ? [{ repository: workspace.repository, ref: workspace.ref }] : workspace?.checkouts ?? []
  const repositories = refs.map(({ repository, ref }) => ({ repositoryKey: runRepositoryKey(repository) ?? repository, name: repository, defaultBranch: null, ref }))
  return { input: { kind: summary.kind, projectId: null, repositories, isolation: repositories.length > 0 ? 'worktree' : null }, summary }
}
