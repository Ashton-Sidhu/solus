import { join } from 'path'
import { app, ipcMain, safeStorage, shell } from 'electron'
import { z } from 'zod'
import type { AccountState } from '@solus/contracts/account-types'
import type { SettingsRequestFailure } from '@solus/contracts/host-api'
import { agentProfileEntriesWriteSchema } from '@solus/contracts/agent-profile'
import { credentialKeySchema, vaultSaveKeyRequestSchema, vaultConnectRequestSchema } from '@solus/contracts/vault'
import { accountSettingsPatchRequestSchema } from '@solus/contracts/settings'
import { createManagedHostRequestSchema, managedHostSpecChangeRequestSchema, updateHostRequestSchema } from '@solus/contracts/uplink'
import type { CreateManagedHostOutcome } from '@solus/contracts/account-types'
import type { CloudAddressChange, CloudAddressState } from '@solus/contracts/cloud-address'
import { hostPolicyAssignRequestSchema, hostPolicyCreateRequestSchema, policyWriteRequestSchema, updateOrganizationRequestSchema } from '@solus/contracts/policy-api'
import { agentProfileCloudRequests } from '@solus/client-core/agent-profile-requests'
import { settingsCloudRequests } from '@solus/client-core/settings-requests'
import { organizationInsightsRequests } from '@solus/client-core/organization-insights-requests'
import { serviceInstallationRequests } from '@solus/client-core/service-installations'
import { serviceInstallationIdSchema, updateServiceInstallationRequestSchema } from '@solus/contracts/services'
import { accountDocumentCall } from '@solus/client-core/account-documents'
import { accountDocumentRequestSchema } from '@solus/contracts/account-documents'
import { secureStorage } from '../secure-storage'
import { AccountStore } from './account-store'
import { AccountSession } from './account-session'
import { DeviceCloudAddress } from './cloud-address'
import { hostDisplayName } from '@solus/server/platform/host-display-name'
import { loopbackAuthorizer } from './loopback-authorizer'
import { organizationInsightsFilterSchema, organizationInsightsPageRequestSchema } from '@solus/contracts/organization-insights'
import { workspaceInsightIdSchema } from '@solus/contracts/solus-api/schemas'
import { desktopUplinkRequests } from './uplink-client'

export const ACCOUNT_CHANNELS = {
  state: 'solus:account-state',
  signIn: 'solus:account-sign-in',
  cancelSignIn: 'solus:account-cancel-sign-in',
  signOut: 'solus:account-sign-out',
  retryVerify: 'solus:account-retry-verify',
  stateChanged: 'solus:account-state-changed',
  cloudAddress: 'solus:cloud-address',
  setCloudAddress: 'solus:cloud-address-set',
  cloudAddressChanged: 'solus:cloud-address-changed',
  uplinkDirectory: 'solus:uplink-directory',
  accountAccessToken: 'solus:account-access-token',
  uplinkStartManagedHost: 'solus:uplink-start-managed-host',
  uplinkStopManagedHost: 'solus:uplink-stop-managed-host',
  uplinkRestartManagedHost: 'solus:uplink-restart-managed-host',
  uplinkUpdateManagedHostSpec: 'solus:uplink-update-managed-host-spec',
  uplinkCreateManagedHost: 'solus:uplink-create-managed-host',
  uplinkReadAccount: 'solus:uplink-read-account',
  uplinkRemoveHost: 'solus:uplink-remove-host',
  uplinkRenameHost: 'solus:uplink-rename-host',
  uplinkKeepHost: 'solus:uplink-keep-host',
  uplinkOrganizationDirectory: 'solus:uplink-organization-directory',
  accountSettingsGet: 'solus:account-settings-get',
  accountSettingsPatch: 'solus:account-settings-patch',
  accountSettingsDelete: 'solus:account-settings-delete',
  accountAgentProfileGet: 'solus:account-agent-profile-get',
  accountAgentProfilePatch: 'solus:account-agent-profile-patch',
  accountAgentProfileDelete: 'solus:account-agent-profile-delete',
  accountDocument: 'solus:account-document',
  accountVault: 'solus:account-vault',
  accountVaultConnect: 'solus:account-vault-connect',
  accountVaultSaveKey: 'solus:account-vault-save-key',
  accountVaultDisconnect: 'solus:account-vault-disconnect',
  organizationPolicyGet: 'solus:organization-policy-get',
  organizationPolicyPut: 'solus:organization-policy-put',
  hostPoliciesGet: 'solus:host-policies-get',
  organizationHostsGet: 'solus:organization-hosts-get',
  hostPolicyCreate: 'solus:host-policy-create',
  hostPolicyPut: 'solus:host-policy-put',
  hostPolicyDelete: 'solus:host-policy-delete',
  hostPolicyAssign: 'solus:host-policy-assign',
  hostPolicyUnassign: 'solus:host-policy-unassign',
  organizationGet: 'solus:organization-get',
  organizationPatch: 'solus:organization-patch',
  serviceInstallationsGet: 'solus:service-installations-get',
  serviceInstallationPatch: 'solus:service-installation-patch',
  serviceInstallationRevoke: 'solus:service-installation-revoke',
  serviceInstallationRunsGet: 'solus:service-installation-runs-get',
  organizationInsightsSummary: 'solus:organization-insights-summary',
  organizationInsightsTurns: 'solus:organization-insights-turns',
  organizationInsightsTurn: 'solus:organization-insights-turn',
} as const

const INVALID_REQUEST: SettingsRequestFailure = { kind: 'error', code: 'invalid_request', message: null }

const hostIdSchema = z.string().min(1).max(64)
const organizationIdSchema = z.string().min(1).max(128)
const policyIdSchema = z.string().min(1).max(128)
const versionSchema = z.string().min(1).max(256)
const createManagedHostOptionsSchema = createManagedHostRequestSchema.omit({ organizationId: true }).strict()
const INVALID_CREATE: CreateManagedHostOutcome = { ok: false, code: 'invalid_request', message: null }
const cloudAddressInputSchema = z.string().max(2048).nullable()
const INVALID_CLOUD_ADDRESS: CloudAddressChange = { ok: false, refusal: 'not-a-url' }
const connectionTokenResourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('host'), hostId: hostIdSchema }).strict(),
  z.object({ kind: z.literal('api') }).strict(),
])

export function registerAccountIpc(broadcast: (channel: string, payload: AccountState | CloudAddressState) => void): AccountSession {
  const cloudAddress = new DeviceCloudAddress(join(app.getPath('userData'), 'cloud-address.json'), process.env.SOLUS_CLOUD_URL)
  const session = new AccountSession({
    cloudOrigin: cloudAddress.current().origin,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    store: new AccountStore(join(app.getPath('userData'), 'account.bin'), secureStorage(safeStorage)),
    authorizer: loopbackAuthorizer({ openExternal: (url) => shell.openExternal(url) }),
    machineName: hostDisplayName(),
    onStateChange: (state) => broadcast(ACCOUNT_CHANNELS.stateChanged, state),
  })

  ipcMain.handle(ACCOUNT_CHANNELS.state, () => session.current())
  ipcMain.handle(ACCOUNT_CHANNELS.signIn, () => session.signIn())
  ipcMain.on(ACCOUNT_CHANNELS.cancelSignIn, () => session.cancelSignIn())
  ipcMain.handle(ACCOUNT_CHANNELS.signOut, () => session.signOut())
  ipcMain.handle(ACCOUNT_CHANNELS.retryVerify, () => session.verify('retry'))
  ipcMain.handle(ACCOUNT_CHANNELS.cloudAddress, () => cloudAddress.current())
  ipcMain.handle(ACCOUNT_CHANNELS.setCloudAddress, (_event, rawAddress) => {
    const address = cloudAddressInputSchema.safeParse(rawAddress)
    if (!address.success) return INVALID_CLOUD_ADDRESS
    const change = cloudAddress.change(address.data, session)
    if (change.ok) broadcast(ACCOUNT_CHANNELS.cloudAddressChanged, change.address)
    return change
  })
  const uplink = desktopUplinkRequests(session)
  ipcMain.handle(ACCOUNT_CHANNELS.uplinkDirectory, () => uplink.listDirectory())
  ipcMain.handle(ACCOUNT_CHANNELS.accountAccessToken, (_event, rawResource, rawOptions) => {
    const resource = connectionTokenResourceSchema.safeParse(rawResource)
    const options = z.object({ refused: z.string().min(1).max(16_384).optional() }).strict().optional().safeParse(rawOptions)
    if (!resource.success || !options.success) return null
    return session.accessToken(resource.data, options.data)
  })
  ipcMain.handle(ACCOUNT_CHANNELS.uplinkStartManagedHost, (_event, rawHostId) => {
    const hostId = hostIdSchema.safeParse(rawHostId)
    return hostId.success ? uplink.startManagedHost(hostId.data) : null
  })
  ipcMain.handle(ACCOUNT_CHANNELS.uplinkStopManagedHost, (_event, rawHostId) => {
    const hostId = hostIdSchema.safeParse(rawHostId)
    return hostId.success ? uplink.stopManagedHost(hostId.data) : null
  })
  ipcMain.handle(ACCOUNT_CHANNELS.uplinkRestartManagedHost, (_event, rawHostId) => {
    const hostId = hostIdSchema.safeParse(rawHostId)
    return hostId.success ? uplink.restartManagedHost(hostId.data) : null
  })
  ipcMain.handle(ACCOUNT_CHANNELS.uplinkUpdateManagedHostSpec, (_event, rawHostId, rawChange) => {
    const hostId = hostIdSchema.safeParse(rawHostId)
    const change = managedHostSpecChangeRequestSchema.safeParse(rawChange)
    return hostId.success && change.success ? uplink.updateManagedHostSpec(hostId.data, change.data) : false
  })
  ipcMain.handle(ACCOUNT_CHANNELS.uplinkCreateManagedHost, (_event, rawOrganizationId, rawOptions) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const options = createManagedHostOptionsSchema.safeParse(rawOptions ?? {})
    return organizationId.success && options.success ? uplink.createManagedHost(organizationId.data, options.data) : INVALID_CREATE
  })
  ipcMain.handle(ACCOUNT_CHANNELS.uplinkReadAccount, () => uplink.readAccount())
  ipcMain.handle(ACCOUNT_CHANNELS.uplinkRemoveHost, (_event, rawHostId) => {
    const hostId = hostIdSchema.safeParse(rawHostId)
    return hostId.success ? uplink.removeHost(hostId.data) : false
  })
  ipcMain.handle(ACCOUNT_CHANNELS.uplinkKeepHost, (_event, rawHostId) => {
    const hostId = hostIdSchema.safeParse(rawHostId)
    return hostId.success ? uplink.keepHost(hostId.data) : false
  })
  ipcMain.handle(ACCOUNT_CHANNELS.uplinkRenameHost, (_event, rawHostId, rawLabel) => {
    const hostId = hostIdSchema.safeParse(rawHostId)
    const body = updateHostRequestSchema.safeParse({ label: rawLabel })
    return hostId.success && body.success ? uplink.renameHost(hostId.data, body.data.label) : false
  })
  ipcMain.handle(ACCOUNT_CHANNELS.uplinkOrganizationDirectory, (_event, rawOrganizationId) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    return organizationId.success ? uplink.loadOrganizationDirectory(organizationId.data) : null
  })

  const cloud = session.cloud()
  const settings = settingsCloudRequests(cloud, () => session.takeStartupSettings())
  ipcMain.handle(ACCOUNT_CHANNELS.accountSettingsGet, () => settings.accountSettingsGet())
  ipcMain.handle(ACCOUNT_CHANNELS.accountSettingsPatch, (_event, rawVersion, rawRequest) => {
    const version = versionSchema.safeParse(rawVersion)
    const request = accountSettingsPatchRequestSchema.safeParse(rawRequest)
    return version.success && request.success ? settings.accountSettingsPatch(version.data, request.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.accountSettingsDelete, () => settings.accountSettingsDelete())
  const agentProfile = agentProfileCloudRequests(cloud)
  ipcMain.handle(ACCOUNT_CHANNELS.accountAgentProfileGet, () => agentProfile.accountAgentProfileGet())
  ipcMain.handle(ACCOUNT_CHANNELS.accountAgentProfilePatch, (_event, rawVersion, rawRequest) => {
    const version = versionSchema.safeParse(rawVersion)
    const request = agentProfileEntriesWriteSchema.safeParse(rawRequest)
    return version.success && request.success ? agentProfile.accountAgentProfilePatch(version.data, request.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.accountAgentProfileDelete, () => agentProfile.accountAgentProfileDelete())
  const accountDocument = accountDocumentCall(cloud)
  ipcMain.handle(ACCOUNT_CHANNELS.accountDocument, (_event, rawRequest) => {
    const request = accountDocumentRequestSchema.safeParse(rawRequest)
    return request.success ? accountDocument(request.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.accountVault, () => agentProfile.accountVault())
  ipcMain.handle(ACCOUNT_CHANNELS.accountVaultConnect, (_event, rawRequest) => {
    const request = vaultConnectRequestSchema.safeParse(rawRequest)
    return request.success ? agentProfile.accountVaultConnect(request.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.accountVaultSaveKey, (_event, rawRequest) => {
    const request = vaultSaveKeyRequestSchema.safeParse(rawRequest)
    return request.success ? agentProfile.accountVaultSaveKey(request.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.accountVaultDisconnect, (_event, rawCredentialKey) => {
    const credentialKey = credentialKeySchema.safeParse(rawCredentialKey)
    return credentialKey.success ? agentProfile.accountVaultDisconnect(credentialKey.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.organizationPolicyGet, (_event, rawOrganizationId) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    return organizationId.success ? settings.organizationPolicyGet(organizationId.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.organizationPolicyPut, (_event, rawOrganizationId, rawVersion, rawRequest) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const version = versionSchema.safeParse(rawVersion)
    const request = policyWriteRequestSchema.safeParse(rawRequest)
    return organizationId.success && version.success && request.success
      ? settings.organizationPolicyPut(organizationId.data, version.data, request.data)
      : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.hostPoliciesGet, (_event, rawOrganizationId) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    return organizationId.success ? settings.hostPoliciesGet(organizationId.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.organizationHostsGet, (_event, rawOrganizationId) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    return organizationId.success ? settings.organizationHostsGet(organizationId.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.hostPolicyCreate, (_event, rawOrganizationId, rawRequest) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const request = hostPolicyCreateRequestSchema.safeParse(rawRequest)
    return organizationId.success && request.success ? settings.hostPolicyCreate(organizationId.data, request.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.hostPolicyPut, (_event, rawOrganizationId, rawPolicyId, rawVersion, rawRequest) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const policyId = policyIdSchema.safeParse(rawPolicyId)
    const version = versionSchema.safeParse(rawVersion)
    const request = policyWriteRequestSchema.safeParse(rawRequest)
    return organizationId.success && policyId.success && version.success && request.success
      ? settings.hostPolicyPut(organizationId.data, policyId.data, version.data, request.data)
      : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.hostPolicyDelete, (_event, rawOrganizationId, rawPolicyId) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const policyId = policyIdSchema.safeParse(rawPolicyId)
    return organizationId.success && policyId.success ? settings.hostPolicyDelete(organizationId.data, policyId.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.hostPolicyAssign, (_event, rawOrganizationId, rawHostId, rawRequest) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const hostId = hostIdSchema.safeParse(rawHostId)
    const request = hostPolicyAssignRequestSchema.safeParse(rawRequest)
    return organizationId.success && hostId.success && request.success
      ? settings.hostPolicyAssign(organizationId.data, hostId.data, request.data)
      : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.hostPolicyUnassign, (_event, rawOrganizationId, rawHostId) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const hostId = hostIdSchema.safeParse(rawHostId)
    return organizationId.success && hostId.success ? settings.hostPolicyUnassign(organizationId.data, hostId.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.organizationGet, (_event, rawOrganizationId) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    return organizationId.success ? settings.organizationGet(organizationId.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.organizationPatch, (_event, rawOrganizationId, rawVersion, rawRequest) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const version = versionSchema.safeParse(rawVersion)
    const request = updateOrganizationRequestSchema.safeParse(rawRequest)
    return organizationId.success && version.success && request.success
      ? settings.organizationPatch(organizationId.data, version.data, request.data)
      : INVALID_REQUEST
  })
  const services = serviceInstallationRequests(cloud)
  ipcMain.handle(ACCOUNT_CHANNELS.serviceInstallationsGet, (_event, rawOrganizationId) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    return organizationId.success ? services.serviceInstallationsGet(organizationId.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.serviceInstallationPatch, (_event, rawOrganizationId, rawInstallationId, rawRequest) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const installationId = serviceInstallationIdSchema.safeParse(rawInstallationId)
    const request = updateServiceInstallationRequestSchema.safeParse(rawRequest)
    return organizationId.success && installationId.success && request.success
      ? services.serviceInstallationPatch(organizationId.data, installationId.data, request.data)
      : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.serviceInstallationRevoke, (_event, rawOrganizationId, rawInstallationId) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const installationId = serviceInstallationIdSchema.safeParse(rawInstallationId)
    return organizationId.success && installationId.success
      ? services.serviceInstallationRevoke(organizationId.data, installationId.data)
      : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.serviceInstallationRunsGet, (_event, rawInstallationId) => {
    const installationId = serviceInstallationIdSchema.safeParse(rawInstallationId)
    return installationId.success ? services.serviceInstallationRunsGet(installationId.data) : INVALID_REQUEST
  })
  const insights = organizationInsightsRequests(cloud)
  ipcMain.handle(ACCOUNT_CHANNELS.organizationInsightsSummary, (_event, rawOrganizationId, rawRequest) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const filter = organizationInsightsFilterSchema.safeParse(rawRequest)
    return organizationId.success && filter.success ? insights.organizationInsightsSummary(organizationId.data, filter.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.organizationInsightsTurns, (_event, rawOrganizationId, rawRequest) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const request = organizationInsightsPageRequestSchema.safeParse(rawRequest)
    return organizationId.success && request.success ? insights.organizationInsightsTurns(organizationId.data, request.data) : INVALID_REQUEST
  })
  ipcMain.handle(ACCOUNT_CHANNELS.organizationInsightsTurn, (_event, rawOrganizationId, rawTurnId) => {
    const organizationId = organizationIdSchema.safeParse(rawOrganizationId)
    const turnId = workspaceInsightIdSchema.safeParse(rawTurnId)
    return organizationId.success && turnId.success ? insights.organizationInsightsTurn(organizationId.data, turnId.data) : INVALID_REQUEST
  })

  void app.whenReady().then(() => {
    session.reloadFromDisk()
    void session.verify('boot')
  })
  return session
}
