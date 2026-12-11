import { SvelteMap } from 'svelte/reactivity'
import type { PolicyApiResult } from '@solus/contracts/host-api'
import type { HostPolicySummary, OrganizationPolicyResponse, PolicyHost } from '@solus/contracts/policy-api'
import type { PolicyCloudRequests } from '@solus/client-core/settings-requests'
import { accountSettingsRequests } from '../../../contexts/account/account-sync.store.svelte'
import { checkPolicyText, newPolicyDocument, policyResultMessage, policyText, readPolicy, type ReadPolicy } from './lib/policy-editor'

export type OrganizationPoliciesView =
  | { status: 'loading' }
  | { status: 'forbidden' }
  | { status: 'signed-out' }
  | { status: 'offline' }
  | { status: 'error'; message: string }
  | {
      status: 'ready'
      organization: OrganizationPolicyResponse
      hostPolicies: { policies: HostPolicySummary[]; hosts: PolicyHost[] } | null
      hostPoliciesError: string | null
      assigning: string | null
      assignmentError: string | null
    }

type ReadyView = Extract<OrganizationPoliciesView, { status: 'ready' }>

export type PolicyEditorTarget = { kind: 'organization' } | { kind: 'host'; policyId: string }

export interface PolicyDraft {
  saved: ReadPolicy
  text: string
  saving: boolean
  error: string | null
  conflict: ReadPolicy | null
}

export class PolicyStore {
  readonly views = new SvelteMap<string, OrganizationPoliciesView>()
  readonly drafts = new SvelteMap<string, PolicyDraft>()
  selectedOrganizationId = $state<string | null>(null)
  builderText = $state(policyText(newPolicyDocument('mdm', 'My organization')))
  private readonly loads = new Map<string, symbol>()

  constructor(private readonly requests: () => PolicyCloudRequests | null = accountSettingsRequests) {}

  viewFor(origin: string, organizationId: string): OrganizationPoliciesView | undefined {
    return this.views.get(viewKey(origin, organizationId))
  }

  draftFor(origin: string, organizationId: string, target: PolicyEditorTarget): PolicyDraft | undefined {
    return this.drafts.get(draftKey(origin, organizationId, target))
  }

  async load(origin: string, organizationId: string): Promise<void> {
    const key = viewKey(origin, organizationId)
    const requests = this.requests()
    if (!requests) {
      this.views.set(key, { status: 'signed-out' })
      return
    }
    const load = Symbol()
    this.loads.set(key, load)
    if (this.views.get(key)?.status !== 'ready') this.views.set(key, { status: 'loading' })
    const [organization, policies, hosts] = await Promise.all([
      requests.organizationPolicyGet(organizationId),
      requests.hostPoliciesGet(organizationId),
      requests.organizationHostsGet(organizationId),
    ])
    if (this.loads.get(key) !== load) return
    if (organization.kind !== 'ok') {
      const previous = this.views.get(key)
      if (previous?.status === 'ready' && (organization.kind === 'offline' || organization.kind === 'error')) return
      this.views.set(key, failedView(organization))
      return
    }
    const previous = this.views.get(key)
    const ready = $state<ReadyView>({
      status: 'ready',
      organization: organization.value,
      hostPolicies: policies.kind === 'ok' && hosts.kind === 'ok' ? { policies: policies.value.items, hosts: hosts.value.items } : previous?.status === 'ready' ? previous.hostPolicies : null,
      hostPoliciesError: policyResultMessage(policies) ?? policyResultMessage(hosts),
      assigning: null,
      assignmentError: null,
    })
    this.views.set(key, ready)
    this.reconcileDraft(origin, organizationId, { kind: 'organization' }, readPolicy(organization.value, 'organization'))
    if (policies.kind === 'ok') {
      for (const policy of policies.value.items) {
        this.reconcileDraft(origin, organizationId, { kind: 'host', policyId: policy.policyId }, readPolicy(policy, 'host'))
      }
    }
  }

  edit(origin: string, organizationId: string, target: PolicyEditorTarget, text: string): void {
    const draft = this.draftFor(origin, organizationId, target)
    if (!draft || draft.saving || draft.conflict || !this.ready(origin, organizationId)?.organization.canManage) return
    draft.text = text
    draft.error = null
  }

  cancel(origin: string, organizationId: string, target: PolicyEditorTarget): void {
    const draft = this.draftFor(origin, organizationId, target)
    if (!draft || draft.saving) return
    draft.text = draft.saved.text
    draft.error = null
    draft.conflict = null
  }

  resolveConflict(origin: string, organizationId: string, target: PolicyEditorTarget, choice: 'use-theirs' | 'keep-mine'): void {
    const draft = this.draftFor(origin, organizationId, target)
    if (!draft?.conflict) return
    const theirs = draft.conflict
    draft.saved = theirs
    if (choice === 'use-theirs') draft.text = theirs.text
    draft.conflict = null
    draft.error = null
  }

  async save(origin: string, organizationId: string, target: PolicyEditorTarget): Promise<void> {
    const draft = this.draftFor(origin, organizationId, target)
    const requests = this.requests()
    if (!draft || !requests || draft.saving || draft.conflict || !this.ready(origin, organizationId)?.organization.canManage) return
    const checked = checkPolicyText(draft.text, target.kind)
    if (!checked.ok) {
      draft.error = checked.issues.join('\n')
      return
    }
    draft.saving = true
    draft.error = null
    const request = { document: checked.document }
    const result: PolicyApiResult<Pick<OrganizationPolicyResponse, 'version' | 'document'>> = target.kind === 'organization'
      ? await requests.organizationPolicyPut(organizationId, draft.saved.version, request)
      : await requests.hostPolicyPut(organizationId, target.policyId, draft.saved.version, request)
    draft.saving = false
    if (result.kind === 'ok') {
      draft.saved = readPolicy(result.value, target.kind)
      draft.text = draft.saved.text
      void this.load(origin, organizationId)
      return
    }
    if (result.kind === 'conflict') {
      await this.load(origin, organizationId)
      if (!draft.conflict) draft.error = policyResultMessage(result)
      return
    }
    if (result.kind === 'forbidden') {
      this.views.set(viewKey(origin, organizationId), { status: 'forbidden' })
      return
    }
    draft.error = policyResultMessage(result)
  }

  async createHostPolicy(origin: string, organizationId: string, name: string, text: string): Promise<{ policyId: string } | { error: string }> {
    const requests = this.requests()
    if (!requests) return { error: 'Sign in to Solus again to change policies.' }
    const checked = checkPolicyText(text, 'host')
    if (!checked.ok) return { error: checked.issues.join('\n') }
    const result = await requests.hostPolicyCreate(organizationId, { name: name.trim(), document: { ...checked.document, name: name.trim() } })
    if (result.kind !== 'ok') return { error: policyResultMessage(result) ?? 'Solus Cloud did not create the policy.' }
    await this.load(origin, organizationId)
    return { policyId: result.value.policyId }
  }

  async deleteHostPolicy(origin: string, organizationId: string, policyId: string): Promise<string | null> {
    const requests = this.requests()
    if (!requests) return 'Sign in to Solus again to change policies.'
    const result = await requests.hostPolicyDelete(organizationId, policyId)
    if (result.kind !== 'ok') return policyResultMessage(result)
    this.drafts.delete(draftKey(origin, organizationId, { kind: 'host', policyId }))
    await this.load(origin, organizationId)
    return null
  }

  async assign(origin: string, organizationId: string, hostId: string, policyId: string | null): Promise<void> {
    const requests = this.requests()
    const view = this.ready(origin, organizationId)
    if (!requests || !view || view.assigning || !view.organization.canManage) return
    view.assigning = hostId
    view.assignmentError = null
    const result = policyId
      ? await requests.hostPolicyAssign(organizationId, hostId, { policyId })
      : await requests.hostPolicyUnassign(organizationId, hostId)
    const current = this.ready(origin, organizationId)
    if (!current) return
    current.assigning = null
    if (result.kind !== 'ok') {
      current.assignmentError = policyResultMessage(result)
      return
    }
    const host = current.hostPolicies?.hosts.find((candidate) => candidate.hostId === hostId)
    if (host) host.policyId = policyId
    void this.load(origin, organizationId)
  }

  private ready(origin: string, organizationId: string): ReadyView | null {
    const view = this.views.get(viewKey(origin, organizationId))
    return view?.status === 'ready' ? view : null
  }

  private reconcileDraft(origin: string, organizationId: string, target: PolicyEditorTarget, read: ReadPolicy): void {
    const key = draftKey(origin, organizationId, target)
    const draft = this.drafts.get(key)
    if (!draft) {
      const created = $state<PolicyDraft>({ saved: read, text: read.text, saving: false, error: null, conflict: null })
      this.drafts.set(key, created)
      return
    }
    if (draft.saving || draft.saved.version === read.version) return
    if (draft.text !== draft.saved.text) {
      draft.conflict = read
      return
    }
    draft.saved = read
    draft.text = read.text
  }
}

function viewKey(origin: string, organizationId: string): string {
  return `${origin}|${organizationId}`
}

function draftKey(origin: string, organizationId: string, target: PolicyEditorTarget): string {
  return `${viewKey(origin, organizationId)}|${target.kind === 'organization' ? 'organization' : `host:${target.policyId}`}`
}

function failedView(result: Exclude<PolicyApiResult<unknown>, { kind: 'ok' }>): OrganizationPoliciesView {
  switch (result.kind) {
    case 'forbidden': return { status: 'forbidden' }
    case 'signed-out': return { status: 'signed-out' }
    case 'offline': return { status: 'offline' }
    default: return { status: 'error', message: policyResultMessage(result) ?? 'Solus could not read these policies.' }
  }
}

export const policyStore = new PolicyStore()
