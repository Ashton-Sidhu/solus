import { encodePathAsFolder, type AgentId, type SessionCtx } from '@solus/contracts/types'
import type { WorkspaceSessionAdmissionRequest } from '@solus/contracts/solus-api'
import { isHostOwner, LOCAL_ORGANIZATION_ID, type Principal } from '../../admission/principal'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { assignSessionOrganization, getSessionRecord, isOrganizationWork } from '../../data/sessions/session-records'
import { claimSessionOwner, sessionIdentityOf, type SessionBirthOptions } from '../../data/sessions/session-identity'
import { sessionIdOfThread } from '../../data/sessions/session-lineage'
import { isChat } from '@solus/contracts/chat'
import { parseUserKey } from '@solus/contracts/user'
import { cloudAccountOf, hostKeyOf, hostUserKey, isHostUserKey } from '../../host/host-user'
import { account } from '../../host/account'
import { cloudOrganizationId, machineKind } from '../../host/machine-kind'
import type { WorkPolicy } from '@solus/contracts/host-policies'
import { ownerKeyOf, type Actor } from '../../admission/actor'
import type { TurnRefusal } from '@solus/contracts/organization-scope'
import { z } from 'zod'
import { TurnRefusedError } from './turn-refusal'


const delegationRefusalSchema = z.object({
  code: z.enum(['ORGANIZATION_ACCESS_REFUSED', 'ORGANIZATION_AUTHORITY_MISSING', 'ORGANIZATION_API_UNAVAILABLE', 'GRANT_REVOKED'])
    .transform((code): TurnRefusal => code === 'GRANT_REVOKED' ? 'ORGANIZATION_AUTHORITY_MISSING' : code),
})

export interface DelegationPort {
  actFor(input: { sessionId: string; userId: string; organizationId: string; admit: boolean; record?: AdmittedRecord }): Promise<void>
  presented(userId: string): Promise<void>
}

type AdmittedRecord = NonNullable<WorkspaceSessionAdmissionRequest['record']>

export interface TurnOrganizationDeps {
  delegations?: DelegationPort
  freshStanding?: () => Promise<void>
  adoptSession?: (sessionId: string, organizationId: string, ownerKey: string, options: { shareWithOrganization: boolean }) => Promise<void>
}

export interface TurnAdmissionContext {
  session: Pick<SessionCtx, 'sessionId' | 'agentSessionId' | 'forked' | 'organizationId' | 'workingDirectory'> & { provider?: AgentId | null }
  parentSessionId?: string
  isContinued?: boolean
}

export async function admitTurnOrganization(ctx: TurnAdmissionContext, actor: Actor, deps: TurnOrganizationDeps): Promise<string> {
  const principal = actor.principal
  const forkSource = ctx.session.forked && ctx.session.agentSessionId ? sessionIdOfThread(ctx.session.agentSessionId) : null
  const record = await getSessionRecord(ANY_ORGANIZATION, forkSource ?? ctx.parentSessionId ?? ctx.session.sessionId)
  const selected = ctx.session.organizationId
  if (machineKind() === 'cloud' || isOrganizationWork(record) || (selected && selected !== LOCAL_ORGANIZATION_ID)) await deps.freshStanding?.()
  const admitted = machineKind() === 'cloud'
    ? await admitOnCloudMachine(ctx, principal, deps, record)
    : await admitOnPersonalMachine(ctx, principal, deps, record)
  const continuing = !forkSource && ctx.parentSessionId === undefined && record !== null
  if (principal.kind !== 'guest' && ctx.session.sessionId) {
    await bornSession(ctx.session.sessionId, admitted, continuing, admitted.birth?.ownerKey ?? ownerKeyOf(actor) ?? hostUserKey())
  }
  return admitted.organizationId
}

async function bornSession(sessionId: string, admitted: TurnAdmission, continuing: boolean, ownerKey: string): Promise<void> {
  const claimed = continuing ? false : await claimSessionOwner(sessionId, { ownerKey, organizationId: admitted.organizationId }, admitted.birth)
  if (!claimed && admitted.decided && admitted.organizationId !== LOCAL_ORGANIZATION_ID) {
    await assignSessionOrganization(sessionId, admitted.organizationId, { published: admitted.birth?.published, admittedAt: admitted.birth?.admittedAt })
  }
}

type StoredRecord = Awaited<ReturnType<typeof getSessionRecord>>

interface TurnAdmission {
  organizationId: string
  decided: boolean
  birth?: SessionBirthOptions & { ownerKey: string }
}

async function admitOnCloudMachine(ctx: TurnAdmissionContext, principal: Principal, deps: TurnOrganizationDeps, record: StoredRecord): Promise<TurnAdmission> {
  const sessionId = ctx.session.sessionId
  const forked = ctx.session.forked === true || ctx.parentSessionId !== undefined
  if (record && !forked) {
    if (isOrganizationWork(record)) {
      await actForPerson(principal, deps, { sessionId, organizationId: record.organizationId, admit: false })
    }
    return { organizationId: record.organizationId, decided: false }
  }
  const admitted = forked ? null : await sessionIdentityOf(sessionId)
  if (admitted?.admittedAt !== null && admitted?.admittedAt !== undefined) return { organizationId: admitted.organizationId, decided: false }
  const organizationId = forked && record ? record.organizationId : await sessionOrganization(ctx, principal, deps)
  if (!organizationId || organizationId !== cloudOrganizationId()) throw cloudMachineRefusal(ctx, principal)
  const isPrivate = ctx.isContinued === true || isChat(ctx.session.workingDirectory)
  const provider = ctx.session.provider
  const firstFacts: AdmittedRecord | undefined = provider
    ? { provider, projectPath: encodePathAsFolder(ctx.session.workingDirectory), cwd: ctx.session.workingDirectory || null, privateToOwner: isPrivate }
    : undefined
  const userId = await actForPerson(principal, deps, { sessionId, organizationId, admit: true, record: firstFacts })
  await deps.adoptSession?.(sessionId, organizationId, userId, { shareWithOrganization: !isPrivate })
  return { organizationId, decided: true, birth: { ownerKey: hostKeyOf(userId), published: true, admittedAt: Date.now() } }
}

function cloudMachineRefusal(ctx: TurnAdmissionContext, principal: Principal): TurnRefusedError {
  const selected = ctx.session.organizationId
  const machineOrganization = cloudOrganizationId()
  if (principal.kind === 'org-member' && principal.organizationId === machineOrganization && (!selected || selected === machineOrganization)) {
    return new TurnRefusedError('ORGANIZATION_AUTHORITY_MISSING', 'This machine does not act for you yet. Sign in to Solus again, then send again.')
  }
  return new TurnRefusedError('ORGANIZATION_REQUIRED', 'This machine runs new work for one organization. Choose that organization in Solus, then send again.')
}

function userStartingWork(principal: Principal): string | null {
  if (principal.kind === 'org-member') return principal.userId
  return isHostOwner(principal) || principal.kind === 'system' ? account.accountId() : null
}

async function sessionOrganization(ctx: TurnAdmissionContext, principal: Principal, deps: TurnOrganizationDeps): Promise<string | null> {
  const selected = ctx.session.organizationId
  const wanted = selected && selected !== LOCAL_ORGANIZATION_ID ? selected : cloudOrganizationId()
  const userId = userStartingWork(principal)
  if (!wanted || !userId || !deps.delegations) return null
  await deps.delegations.presented(userId)
  return account.organizationsOf(userId).includes(wanted) ? wanted : null
}

function accountActedFor(principal: Principal, deps: TurnOrganizationDeps, admit: boolean): string | null {
  if (principal.kind === 'org-member') return principal.userId
  if (principal.kind !== 'guest' || admit) return null
  const sharer = principal.share.sharedByUserId
  if (isHostUserKey(sharer)) return cloudAccountOf(sharer)
  const sharerId = parseUserKey(sharer)
  return sharerId.kind === 'account' ? sharerId.accountId : null
}

async function actForPerson(principal: Principal, deps: TurnOrganizationDeps, input: { sessionId: string; organizationId: string; admit: boolean; record?: AdmittedRecord }): Promise<string> {
  const userId = accountActedFor(principal, deps, input.admit)
  if (!userId) {
    if (principal.kind === 'system' && !input.admit) return ''
    throw new TurnRefusedError('ORGANIZATION_REQUIRED', 'Organization work on this machine needs your Solus account. Connect through Solus with an organization selected.')
  }
  if (!deps.delegations) throw new TurnRefusedError('ORGANIZATION_API_UNAVAILABLE', 'This machine is not linked to a Solus API. Link it again to run organization work.')
  try {
    await deps.delegations.actFor({ ...input, userId })
  } catch (error) {
    const refused = delegationRefusalSchema.safeParse(error)
    const refusal: TurnRefusal = refused.success ? refused.data.code : 'ORGANIZATION_API_UNAVAILABLE'
    throw new TurnRefusedError(refusal, error instanceof Error ? error.message : String(error))
  }
  return userId
}

async function admitOnPersonalMachine(ctx: TurnAdmissionContext, principal: Principal, deps: TurnOrganizationDeps, record: StoredRecord): Promise<TurnAdmission> {
  const sessionId = ctx.session.sessionId
  const organizationId = record?.organizationId ?? (await sessionIdentityOf(sessionId))?.organizationId ?? LOCAL_ORGANIZATION_ID
  if (organizationId !== LOCAL_ORGANIZATION_ID) return { organizationId, decided: false }
  const wanted = await sessionOrganization(ctx, principal, deps)
  return wanted ? { organizationId: wanted, decided: true } : { organizationId: LOCAL_ORGANIZATION_ID, decided: false }
}

export async function mayAnswerFor(principal: Principal, sessionId: string, deps: TurnOrganizationDeps): Promise<boolean> {
  if (machineKind() !== 'cloud') return true
  const record = await getSessionRecord(ANY_ORGANIZATION, sessionId)
  if (!isOrganizationWork(record)) return true
  try {
    await actForPerson(principal, deps, { sessionId, organizationId: record.organizationId, admit: false })
    return true
  } catch {
    return false
  }
}

export async function inheritSessionOrganization(sessionId: string, organizationId: string): Promise<void> {
  const born = await claimSessionOwner(sessionId, { ownerKey: hostUserKey(), organizationId })
  if (!born) await assignSessionOrganization(sessionId, organizationId)
}

export interface UnattendedWorkRefusal {
  code: TurnRefusal
  message: string
}

export function unattendedOrganizationRefusal(work: WorkPolicy, unverified: boolean): UnattendedWorkRefusal | null {
  if (unverified && !work.allowsUnverifiedWebhooks()) {
    return { code: 'ORGANIZATION_NOT_ALLOWED', message: 'A policy does not allow unverified webhooks here. Choose a verification scheme.' }
  }
  return null
}
