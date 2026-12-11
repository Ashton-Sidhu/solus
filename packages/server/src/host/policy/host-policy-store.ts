import { HostPolicies, type PolicyRefusal } from '@solus/contracts/host-policies'
import {
  policyDocumentSchema,
  policyValidation,
  type OrganizationPolicies,
  type PolicyRefusalCode,
  type PolicySet,
  type PolicySource,
} from '@solus/contracts/policy'
import { createLogger } from '../../logger'
import type { HostOrganization } from '@solus/contracts/uplink'
import type { HostStanding } from '../organizations'
import type { MdmPolicy } from './mdm-policy'

const log = createLogger('main', 'host-policy-store')

export class PolicyRefusedError extends Error {
  constructor(readonly code: PolicyRefusalCode, message: string) {
    super(message)
    this.name = 'PolicyRefusedError'
  }
}

export function enforce(refusal: PolicyRefusal | null): void {
  if (refusal) throw new PolicyRefusedError(refusal.code, refusal.message)
}

export interface HostPolicyStoreDeps {
  mdm: MdmPolicy | null
  standing: () => HostStanding | null
}

export class HostPolicyStore {
  private cached: { standing: HostStanding | null; policies: HostPolicies } | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: HostPolicyStoreDeps) {}

  mdm(): MdmPolicy | null {
    return this.deps.mdm
  }

  current(): HostPolicies {
    const standing = this.deps.standing()
    if (this.cached?.standing === standing) return this.cached.policies
    const policies = new HostPolicies(buildPolicySet(this.deps.mdm, standing))
    this.cached = { standing, policies }
    return policies
  }

  cloudKeepsSessions(): boolean {
    return this.deps.standing()?.sessionCloudSync !== false
  }

  isSharedHost(): boolean {
    const standing = this.deps.standing()
    return !!standing && (standing.hostOwnerOrganizationId !== null || standing.organizations.some((organization) => organization.shared))
  }

  standingChanged(): void {
    this.cached = null
    for (const listener of this.listeners) {
      try { listener() } catch (error) {
        log.warn('policy_listener_failed', { error: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
}

export function buildPolicySet(mdm: MdmPolicy | null, standing: HostStanding | null): PolicySet {
  const set: PolicySet = {
    mdm: mdm ? { kind: 'mdm', organizationId: null, document: mdm.document } : null,
    hostOwnerOrganizationId: standing?.hostOwnerOrganizationId ?? null,
    organizations: {},
  }
  for (const organization of standing?.organizations ?? []) {
    set.organizations[organization.organizationId] = decodeOrganization(organization)
  }
  return set
}

function decodeOrganization({ organizationId, name, policy, hostPolicy }: HostOrganization): OrganizationPolicies {
  const decodedPolicy = policyValidation(policyDocumentSchema('organization').safeParse(policy))
  if (!decodedPolicy.ok) {
    log.warn('organization_policy_unenforceable', { organizationId, issues: decodedPolicy.issues })
    return { state: 'unenforceable', organizationName: name, reason: decodedPolicy.issues.join('; ') }
  }
  let decodedHost: PolicySource | null = null
  if (hostPolicy) {
    const result = policyValidation(policyDocumentSchema('host').safeParse(hostPolicy.document))
    if (!result.ok) {
      log.warn('host_policy_unenforceable', { organizationId, policyId: hostPolicy.policyId, issues: result.issues })
      return { state: 'unenforceable', organizationName: name, reason: result.issues.join('; ') }
    }
    decodedHost = { kind: 'host', organizationId, document: result.document }
  }
  return { state: 'ready', policy: { kind: 'organization', organizationId, document: decodedPolicy.document }, hostPolicy: decodedHost }
}

let installed = new HostPolicyStore({ mdm: null, standing: () => null })

export function useHostPolicyStore(store: HostPolicyStore): void {
  installed = store
}

export function hostPolicyStore(): HostPolicyStore {
  return installed
}

export function hostPolicies(): HostPolicies {
  return installed.current()
}

export type SessionCloudSyncRefusal = 'person-not-signed-in' | 'cloud-off' | 'policy-forbids' | 'policy-not-available'
export type SessionCloudSyncDecision = { allowed: true } | { allowed: false; reason: SessionCloudSyncRefusal }

export function sessionCloudCopyRefusal(organizationId: string): Exclude<SessionCloudSyncRefusal, 'person-not-signed-in'> | null {
  if (!installed.cloudKeepsSessions()) return 'cloud-off'
  const policy = hostPolicies().forWork(organizationId)
  if (policy.refusal) return 'policy-not-available'
  return policy.sessionCloudSync()?.value === false ? 'policy-forbids' : null
}

export function sessionCloudSyncDecision(organizationId: string, actingPerson: { accountId: string } | null): SessionCloudSyncDecision {
  if (!actingPerson) return { allowed: false, reason: 'person-not-signed-in' }
  const reason = sessionCloudCopyRefusal(organizationId)
  return reason ? { allowed: false, reason } : { allowed: true }
}
