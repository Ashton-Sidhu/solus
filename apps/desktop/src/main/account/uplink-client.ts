import {
  accountResponseSchema,
  directoryResponseSchema,
  enrollmentTicketResponseSchema,
  managedHostRestartResponseSchema,
  managedHostSpecChangeResponseSchema,
  managedHostStartResponseSchema,
  managedHostStopResponseSchema,
  organizationDirectorySchema,
  type AccountResponse,
  type ManagedHostLifecycle,
  type ManagedHostSpecChangeRequest,
  type ManagedHostSpecRequest,
  type OrganizationDirectory,
  type UplinkDirectory,
  type UplinkEnrollmentTicket,
} from '@solus/contracts/uplink'
import type { CreateManagedHostOutcome } from '@solus/contracts/account-types'
import { createManagedHostBody, createManagedHostOutcome } from '@solus/client-core/cloud-account'
import { createLogger } from '@solus/server/logger'

const log = createLogger('main', 'uplink-client')


export interface CloudRequester {
  readonly cloudOrigin: string
  cloudRequest(path: string, init?: RequestInit): Promise<Response | null>
}

export async function listDirectory(client: CloudRequester): Promise<UplinkDirectory | null> {
  const response = await client.cloudRequest('/v1/hosts')
  if (!response?.ok) {
    log.info('uplink_directory_unavailable', { status: response?.status ?? null })
    return null
  }
  const parsed = directoryResponseSchema.safeParse(await response.json().catch(() => null))
  if (!parsed.success) {
    log.warn('uplink_directory_malformed', {})
    return null
  }
  const { hosts, workspaces, sessionCloudSync } = parsed.data
  log.info('uplink_directory_read', { hosts: hosts.length, workspaces: workspaces.length })
  return { directoryUrl: client.cloudOrigin, hosts, workspaces, sessionCloudSync }
}

export async function startManagedHost(client: CloudRequester, hostId: string): Promise<ManagedHostLifecycle | null> {
  const response = await client.cloudRequest(`/v1/hosts/${encodeURIComponent(hostId)}/start`, { method: 'POST' })
  if (!response?.ok) {
    log.info('managed_host_start_refused', { hostId, status: response?.status ?? null })
    return null
  }
  const parsed = managedHostStartResponseSchema.safeParse(await response.json().catch(() => null))
  return parsed.success ? parsed.data.lifecycle : null
}

export async function stopManagedHost(client: CloudRequester, hostId: string): Promise<ManagedHostLifecycle | null> {
  const response = await client.cloudRequest(`/v1/hosts/${encodeURIComponent(hostId)}/stop`, { method: 'POST' })
  if (!response?.ok) {
    log.info('managed_host_stop_refused', { hostId, status: response?.status ?? null })
    return null
  }
  const parsed = managedHostStopResponseSchema.safeParse(await response.json().catch(() => null))
  return parsed.success ? parsed.data.lifecycle : null
}

export async function restartManagedHost(client: CloudRequester, hostId: string): Promise<ManagedHostLifecycle | null> {
  const response = await client.cloudRequest(`/v1/hosts/${encodeURIComponent(hostId)}/restart`, { method: 'POST' })
  if (!response?.ok) {
    log.info('managed_host_restart_refused', { hostId, status: response?.status ?? null })
    return null
  }
  const parsed = managedHostRestartResponseSchema.safeParse(await response.json().catch(() => null))
  return parsed.success ? parsed.data.lifecycle : null
}

export async function updateManagedHostSpec(client: CloudRequester, hostId: string, change: ManagedHostSpecChangeRequest): Promise<boolean | null> {
  const response = await client.cloudRequest(`/v1/hosts/${encodeURIComponent(hostId)}/spec`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(change),
  })
  if (!response?.ok) {
    log.info('managed_host_spec_refused', { hostId, status: response?.status ?? null })
    return null
  }
  const parsed = managedHostSpecChangeResponseSchema.safeParse(await response.json().catch(() => null))
  return parsed.success ? parsed.data.changed : null
}

export async function deleteManagedHost(client: CloudRequester, hostId: string): Promise<boolean> {
  const response = await client.cloudRequest(`/v1/hosts/${encodeURIComponent(hostId)}/machine`, { method: 'DELETE' })
  if (!response?.ok && response?.status !== 404) {
    log.info('managed_host_delete_refused', { hostId, status: response?.status ?? null })
    return false
  }
  log.info('managed_host_deleted', { hostId, status: response.status })
  return true
}

export async function createManagedHost(
  client: CloudRequester,
  organizationId: string,
  options: { label?: string; spec?: ManagedHostSpecRequest },
): Promise<CreateManagedHostOutcome> {
  const response = await client.cloudRequest('/v1/hosts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(createManagedHostBody(organizationId, options)),
  })
  const outcome = await createManagedHostOutcome(response)
  log.info('managed_host_create_answered', { organizationId, ok: outcome.ok, code: outcome.ok ? null : outcome.code })
  return outcome
}

export async function readAccount(client: CloudRequester): Promise<AccountResponse | null> {
  const response = await client.cloudRequest('/v1/account')
  if (!response?.ok) return null
  const parsed = accountResponseSchema.safeParse(await response.json().catch(() => null))
  return parsed.success ? parsed.data : null
}

export async function removeHost(client: CloudRequester, hostId: string): Promise<boolean> {
  const response = await client.cloudRequest(`/v1/hosts/${encodeURIComponent(hostId)}`, { method: 'DELETE' })
  if (!response?.ok && response?.status !== 404) {
    log.info('host_remove_refused', { hostId, status: response?.status ?? null })
    return false
  }
  log.info('host_removed', { hostId, status: response.status })
  return true
}

export async function renameHost(client: CloudRequester, hostId: string, label: string): Promise<boolean> {
  const response = await client.cloudRequest(`/v1/hosts/${encodeURIComponent(hostId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ label }),
  })
  if (!response?.ok) {
    log.info('host_rename_refused', { hostId, status: response?.status ?? null })
    return false
  }
  log.info('host_renamed', { hostId })
  return true
}

export async function loadOrganizationDirectory(client: CloudRequester, organizationId: string): Promise<OrganizationDirectory | null> {
  const response = await client.cloudRequest(`/v1/orgs/${encodeURIComponent(organizationId)}/directory`)
  if (!response?.ok) return null
  const parsed = organizationDirectorySchema.safeParse(await response.json().catch(() => null))
  return parsed.success ? parsed.data : null
}

export async function issueEnrollmentTicket(client: CloudRequester): Promise<UplinkEnrollmentTicket | null> {
  const response = await client.cloudRequest('/v1/enrollment-tickets', { method: 'POST' })
  if (!response?.ok) return null
  const parsed = enrollmentTicketResponseSchema.safeParse(await response.json().catch(() => null))
  return parsed.success ? { ...parsed.data, directoryUrl: client.cloudOrigin } : null
}
