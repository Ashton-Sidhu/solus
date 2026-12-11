import {
  organizationPolicyTemplate,
  policyDocumentSchema,
  policyValidation,
  type PolicyDocument,
  type PolicyKind,
} from '@solus/contracts/policy'
import { z } from 'zod'
import type { HostPolicySummary, OrganizationPolicyResponse, PolicyHost } from '@solus/contracts/policy-api'
import type { PolicyApiResult } from '@solus/contracts/host-api'


export type PolicyTextCheck = { ok: true; document: PolicyDocument } | { ok: false; issues: string[] }

export function checkPolicyText(text: string, kind: PolicyKind): PolicyTextCheck {
  let input: unknown
  try {
    input = JSON.parse(text)
  } catch (error) {
    return { ok: false, issues: [`Not valid JSON: ${error instanceof Error ? error.message : String(error)}`] }
  }
  return policyValidation(policyDocumentSchema(kind).safeParse(input))
}

export function policyText(document: PolicyDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`
}

export interface ReadPolicy {
  version: string
  text: string
  document: PolicyDocument | null
}

export function readPolicy(response: Pick<OrganizationPolicyResponse, 'version' | 'document'>, kind: PolicyKind): ReadPolicy {
  const decoded = policyValidation(policyDocumentSchema(kind).safeParse(response.document))
  return {
    version: response.version,
    text: `${JSON.stringify(response.document, null, 2)}\n`,
    document: decoded.ok ? decoded.document : null,
  }
}

export function newPolicyDocument(kind: PolicyKind, organizationName: string, name?: string): PolicyDocument {
  const organization = { name: organizationName.trim() || 'My organization' }
  if (kind === 'organization') return organizationPolicyTemplate(organization.name)
  return name ? { schemaVersion: 1, organization, name } : { schemaVersion: 1, organization }
}

export function copyAsNew(document: PolicyDocument): PolicyDocument {
  const { revision: _revision, ...copy } = document
  return copy
}

export interface PolicyDifference {
  path: string
  change: 'added' | 'removed' | 'changed'
  before?: string
  after?: string
}

export function policyDifferences(before: PolicyDocument | null, after: PolicyDocument): PolicyDifference[] {
  const left = before ? leaves(jsonTreeSchema.parse(before)) : new Map<string, string>()
  const right = leaves(jsonTreeSchema.parse(after))
  const paths = [...new Set([...left.keys(), ...right.keys()])].sort()
  const out: PolicyDifference[] = []
  for (const path of paths) {
    const was = left.get(path)
    const is = right.get(path)
    if (was === is) continue
    if (was === undefined) out.push({ path, change: 'added', after: is })
    else if (is === undefined) out.push({ path, change: 'removed', before: was })
    else out.push({ path, change: 'changed', before: was, after: is })
  }
  return out
}

type JsonTree = { kind: 'object'; entries: [string, JsonTree][] } | { kind: 'leaf'; json: string }

const jsonTreeSchema: z.ZodType<JsonTree> = z.lazy(() => z.union([
  z.record(z.string(), jsonTreeSchema.optional()).transform((record): JsonTree => ({
    kind: 'object',
    entries: Object.entries(record).flatMap(([key, child]): [string, JsonTree][] => (child ? [[key, child]] : [])),
  })),
  z.json().transform((value): JsonTree => ({ kind: 'leaf', json: JSON.stringify(value) })),
]))

function leaves(tree: JsonTree, prefix = '', out = new Map<string, string>()): Map<string, string> {
  if (tree.kind === 'leaf') {
    if (prefix) out.set(prefix, tree.json)
    return out
  }
  if (tree.entries.length === 0 && prefix) out.set(prefix, '{}')
  for (const [key, child] of tree.entries) leaves(child, prefix ? `${prefix}.${key}` : key, out)
  return out
}

export function differenceLine(difference: PolicyDifference): string {
  switch (difference.change) {
    case 'added': return `${difference.path}: set to ${difference.after}`
    case 'removed': return `${difference.path}: removed (was ${difference.before})`
    case 'changed': return `${difference.path}: ${difference.before} → ${difference.after}`
  }
}

export interface AssignableHostPolicy {
  policyId: string
  name: string
  blockedReason: string | null
}

export function assignableHostPolicies(host: PolicyHost, organizationId: string, policies: readonly HostPolicySummary[]): AssignableHostPolicy[] {
  const owner = host.hostOwner && host.hostOwner.organizationId !== organizationId ? host.hostOwner : null
  return policies.map((policy) => ({
    policyId: policy.policyId,
    name: policy.name,
    blockedReason: owner && holdsHostSection(policy)
      ? `${owner.name} manages this host's settings. Only a host policy without host settings can be assigned.`
      : null,
  }))
}

export function policyHostDetail(host: PolicyHost, organizationId: string, policies: readonly HostPolicySummary[]): string {
  const assigned = host.policyId ? policies.find((policy) => policy.policyId === host.policyId)?.name ?? 'A removed policy' : 'No host policy'
  if (!host.hostOwner) return assigned
  return host.hostOwner.organizationId === organizationId
    ? `${assigned} · this organization manages the host's settings`
    : `${assigned} · host settings managed by ${host.hostOwner.name}`
}

function holdsHostSection(policy: HostPolicySummary): boolean {
  const decoded = policyValidation(policyDocumentSchema('host').safeParse(policy.document))
  return !decoded.ok || decoded.document.host !== undefined
}

export function policyResultMessage(result: PolicyApiResult<unknown>): string | null {
  switch (result.kind) {
    case 'ok': return null
    case 'conflict': return 'Another owner saved this policy while you edited it. Nothing of yours was saved.'
    case 'rejected':
      return result.reason === 'host_owned_by_other_organization'
        ? `Another organization manages this host's settings. ${result.issues.join(' ')}`.trim()
        : `Solus Cloud refused this policy: ${result.issues.join('; ')}`
    case 'forbidden': return 'Only owners of this organization can change its policies.'
    case 'signed-out': return 'Sign in to Solus again to change policies.'
    case 'offline': return 'Solus could not reach your account. Nothing was saved. Try again when you are online.'
    case 'error': return result.message ?? `Solus Cloud did not accept the change (${result.code}).`
  }
}
