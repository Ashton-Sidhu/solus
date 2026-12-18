import { setTimeout as sleep } from 'node:timers/promises'
import { clampPermissionMode } from '@solus/contracts/policy'
import { outputSchemaProblem } from '@solus/contracts/run-output-schema'
import { runClaimOf, type RunTokenClaims } from '@solus/contracts/service-runs'
import { providerDefaultModel, providerModelOptions } from '@solus/contracts/provider-model-settings'
import { personalSettingsWithDefaults } from '@solus/contracts/settings'
import { AGENT_LABELS, SESSION_AGENT_IDS, type AgentId, type PermissionMode, type SessionRunInput } from '@solus/contracts/types'
import type { User } from '@solus/contracts/user'
import { ownerKeyOf, unattendedActorFor, type Actor } from '../../admission/actor'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { readRunSession, readServiceSession, type RunSessionRecord } from '../../data/service-runs/service-run-store'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { getSessionRecord } from '../../data/sessions/session-records'
import { SessionViewer } from '../../data/sessions/session-states'
import { account } from '../../host/account'
import { hostUser } from '../../host/host-user'
import { cloudOrganizationId, hasManagedCompute, machineKind } from '../../host/machine-kind'
import { memberUsers } from '../../host/member-users'
import { hostPolicies } from '../../host/policy/host-policy-store'
import { createLogger } from '../../logger'
import { actingPersonalSettings, actingPreferences } from '../person-settings'
import { rootPermissionMode } from '../sessions/child-permissions'
import type { SessionRuntime } from '../session-runtime'
import { withActorScope } from '../seats/acting-identity'
import { SeatRequiredError } from '../seats/seat-manager'
import type { HostedInput } from './hosted-run'
import type { RunCredentials } from './run-resources'
import { RunFailure } from './run-failure'
import { outputSchemaError } from './structured-output'

const log = createLogger('ServiceRuns', 'run-admission.ts')

const WORKSPACE_WAIT_MS = 60_000
const WORKSPACE_POLL_MS = 1_000

export interface RunAdmissionDeps {
  runtime: SessionRuntime
  readStanding(): Promise<void>
  ownerUserId(): string | null
}

export interface RunSelection extends Pick<SessionRunInput, 'provider' | 'permissionMode' | 'reasoningEffort'> {
  modelId: string | null
}

export interface AdmittedRun {
  agent: RunSelection
  actor: Actor
  isNew: boolean
  saved: RunSessionRecord | null
}

export interface PersonRunAdmission {
  runId: string
  actor: Actor
  organizationId: string
  sessionId: string
  input: HostedInput
  credentials: Omit<RunCredentials, 'geminiApiKey'>
}


const refused = (detail: string): RunFailure => new RunFailure('admission_refused', detail)

function assertFitsToken({ workspace, max_permission_mode, max_duration_seconds }: RunTokenClaims, input: HostedInput): void {
  const allowed = new Set(workspace.repositories)
  const asked = input.workspace.repositories.map((repository) => repository.repositoryKey)
  const fits = input.workspace.kind === workspace.kind
    && input.workspace.projectId === workspace.project_id
    && input.workspace.isolation === workspace.isolation
    && asked.length === allowed.size && asked.every((repositoryKey) => allowed.has(repositoryKey))
    && (!input.agent.permissionMode || clampPermissionMode(input.agent.permissionMode, max_permission_mode) === input.agent.permissionMode)
    && input.maxDurationSeconds === max_duration_seconds
  if (!fits) throw refused('The input of the run asks for more than its token says.')
}

function assertSupported(provider: AgentId, { outputSchema }: HostedInput, hasEnvironment: boolean): void {
  if (provider !== 'replay' && !SESSION_AGENT_IDS.some((id) => id === provider)) {
    throw new RunFailure('agent_not_available', `Solus does not start sessions on ${AGENT_LABELS[provider]}.`)
  }
  if (provider === 'antigravity' && (outputSchema || hasEnvironment)) {
    throw new RunFailure('agent_not_available', 'Antigravity does not support a run environment or structured output.')
  }
  const schemaProblem = outputSchema && (outputSchemaProblem(outputSchema) ?? outputSchemaError(outputSchema))
  if (schemaProblem) throw refused(schemaProblem)
}

export class RunAdmission {
  constructor(private readonly deps: RunAdmissionDeps) {}

  async admit(claims: RunTokenClaims, input: HostedInput, credentials: RunCredentials): Promise<AdmittedRun> {
    assertFitsToken(claims, input)
    await this.deps.readStanding()
    if (!account.person(claims.sub)) await this.deps.readStanding()
    const actor = this.actorFor(claims)
    await this.workspaceOf(claims.sub)
    const session = await this.sessionOf(claims, actor)
    return withActorScope(actor, async () => {
      const previous = session ? (await this.deps.runtime.dispatch.unattendedRunInput(claims.session_id)).input : null
      const serviceDenial = hostPolicies().forWork(claims.organization_id).serviceDenial({ id: claims.client_id, name: claims.service_name })
      if (serviceDenial) throw new RunFailure('policy_refused', serviceDenial.message)
      const agent = this.selectAgent(claims.organization_id, input.agent, previous, claims.max_permission_mode)
      assertSupported(agent.provider, input, Object.keys(credentials.env).length > 0)
      const { runId } = runClaimOf(claims)
      const geminiApiKey = agent.provider === 'antigravity' ? credentials.geminiApiKey : undefined
      if (geminiApiKey === null) throw new RunFailure('agent_sign_in_required', 'An administrator must set the Gemini API key in organization Services.')
      if (geminiApiKey && !hasManagedCompute()) throw refused('Only a managed service machine can use the organization Gemini API key.')
      this.deps.runtime.runResources.hold(runId, actor, { ...credentials, geminiApiKey }, input.outputSchema)
      await this.assertAgent(actor, agent.provider, runId)
      return { actor, isNew: session === null, saved: session, agent }
    })
  }

  async admitPerson({ runId, actor, organizationId, sessionId, input, credentials }: PersonRunAdmission): Promise<AdmittedRun> {
    const isNew = !resolveSessionLineageById(sessionId)?.active.providerSessionId
    if (actor.principal.kind === 'org-member') await this.workspaceOf(actor.principal.userId)
    return withActorScope(actor, async () => {
      const previous = isNew ? null : (await this.deps.runtime.dispatch.unattendedRunInput(sessionId)).input
      const agent = this.selectAgent(organizationId, input.agent, previous, null)
      assertSupported(agent.provider, input, Object.keys(credentials.env).length > 0)
      this.deps.runtime.runResources.hold(runId, actor, credentials, input.outputSchema)
      await this.assertAgent(actor, agent.provider, runId)
      return { actor, isNew, saved: readRunSession(sessionId), agent }
    })
  }

  private actorFor(claims: RunTokenClaims): Actor {
    const { sub: sponsor, organization_id: organizationId, service_name: serviceName } = claims
    const user = machineKind() === 'cloud' ? this.memberHere(sponsor, organizationId) : this.ownerHere(sponsor)
    if (!account.organizationsOf(sponsor).includes(organizationId)) throw refused('This host does not act for the sponsor in that organization.')
    const actor = unattendedActorFor(user, organizationId, serviceName)
    if (!actor) throw refused('Only the owner of this host, or a member of the organization of this cloud machine, sponsors runs here.')
    return actor
  }

  private ownerHere(sponsor: string): User {
    const owner = hostUser()
    if (!owner || sponsor !== account.accountId() || sponsor !== this.deps.ownerUserId()) throw refused('The sponsor of the run is not the owner of this host.')
    if (account.connectionAnswer() !== 'connected') throw refused('This host is not connected to the account of its owner.')
    return owner
  }

  private memberHere(sponsor: string, organizationId: string): User {
    const person = account.person(sponsor)
    if (organizationId !== cloudOrganizationId() || !person) throw refused('The sponsor of the run is not a member of the organization of this cloud machine.')
    const user: User = { id: { kind: 'account', accountId: sponsor }, displayName: person.displayName ?? person.email ?? 'A member' }
    if (person.email) user.email = person.email
    return user
  }

  private selectAgent(organizationId: string, asked: HostedInput['agent'], previous: SessionRunInput | null, maxMode: PermissionMode | null): RunSelection {
    const work = hostPolicies().forWork(organizationId)
    const settings = personalSettingsWithDefaults(actingPersonalSettings().settings)
    if (previous && asked.provider && previous.provider !== asked.provider) throw refused('The session uses a different provider.')
    const provider = previous?.provider ?? asked.provider ?? settings.activeAgent
    const modelId = asked.modelId ?? previous?.model ?? providerDefaultModel(provider, settings.defaultModels[provider])
    const saved = modelId ? settings.modelOptionsByProvider[provider]?.[modelId] : undefined
    const reasoningEffort = asked.reasoningEffort ?? (previous && previous.model === modelId
      ? previous.reasoningEffort
      : providerModelOptions(provider, modelId, saved).reasoningEffort)
    const mode = rootPermissionMode(work, asked.permissionMode ?? previous?.permissionMode, actingPreferences(organizationId))
    const permissionMode = maxMode ? clampPermissionMode(mode, maxMode) : mode
    const denial = work.runDenial({ mode: permissionMode, provider, model: modelId })
    if (denial) throw new RunFailure('policy_refused', denial.message)
    return { provider, modelId, reasoningEffort, permissionMode }
  }

  private async workspaceOf(userId: string): Promise<void> {
    const users = memberUsers()
    const until = Date.now() + WORKSPACE_WAIT_MS
    while (users && !users.userOf(userId)) {
      if (Date.now() > until) throw refused('The workspace of the sponsor on this machine is not ready.')
      await sleep(WORKSPACE_POLL_MS)
    }
  }

  private async assertAgent(actor: Actor, provider: AgentId, runId: string): Promise<void> {
    const { runtime } = this.deps
    if (!runtime.getBackendIds().includes(provider)) throw new RunFailure('agent_not_available', `${AGENT_LABELS[provider]} does not run on this host.`)
    try {
      await runtime.seatForTurn(actor, provider, [runId])
    } catch (error) {
      if (error instanceof SeatRequiredError) throw new RunFailure('agent_sign_in_required', error.message)
      log.warn('service_run_seat_failed', { provider, error: error instanceof Error ? error.message : String(error) })
      throw new RunFailure('agent_sign_in_required', `Solus could not prepare the ${AGENT_LABELS[provider]} login of the sponsor on this host.`)
    }
  }

  private async sessionOf(claims: RunTokenClaims, actor: Actor): Promise<RunSessionRecord | null> {
    const { session_id: sessionId, installation_id: installationId } = claims
    const { runtime } = this.deps
    const session = readServiceSession(sessionId)
    const isTaken = await getSessionRecord(ANY_ORGANIZATION, sessionId) !== null || (claims.new_session && runtime.activeSessions.has(sessionId))
    if (session ? session.installationId !== installationId : isTaken) throw refused('This installation did not start the session on this host.')
    if (!session) {
      if (claims.new_session) return null
      throw new RunFailure('session_ended', 'The session is no longer on its host.')
    }
    if (runtime.sessionSync?.newerCopyOf(sessionId)) throw new RunFailure('session_moved', 'The session continues on a different host.')
    const ownerKey = ownerKeyOf(actor)
    const view = ownerKey ? await new SessionViewer(sessionId, ownerKey).view() : null
    if (view && view.archivedAt !== null) throw new RunFailure('session_ended', 'The session is archived.')
    return resolveSessionLineageById(sessionId)?.active.providerSessionId ? session : null
  }
}
