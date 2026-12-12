import { z } from 'zod'
import {
  AGENT_PROFILE_MAX_TOTAL_BYTES,
  accountAgentProfileResponseSchema,
  agentProfileEntriesWriteSchema,
} from '../agent-profile'
import { appSignInEntryRequestSchema, appSignInEntrySchema, appSignInSchema } from '../app-deployments'
import { HOST_LIST_MAX_BYTES, accountHostListPatchRequestSchema, accountHostListResponseSchema } from '../host-list'
import type { ApiOperation } from '../openapi-document'
import {
  organizationInsightsFilterSchema,
  organizationInsightsPageRequestSchema,
  organizationInsightsPageSchema,
  organizationInsightsSummarySchema,
  organizationInsightsTurnDetailSchema,
} from '../organization-insights'
import * as policies from '../policy-api'
import * as publishedApps from '../published-apps'
import { MAX_PERSONAL_SETTINGS_BYTES, accountSettingsPatchRequestSchema, accountSettingsResponseSchema } from '../settings'
import { keptFolderAccessRequestSchema, keptFolderAccessSchema, keptFolderCreateRequestSchema, keptFolderSchema } from '../kept-folders'
import { sharedProjectDraftSchema, sharedProjectListSchema, sharedProjectSchema } from '../shared-projects'
import * as uplink from '../uplink'
import * as vault from '../vault'

export const cloudApiCallers = {
  person: ['oauth', 'session'],
  personOrHost: ['oauth', 'session', 'delegated'],
  directoryReader: ['oauth', 'session', 'delegated'],
  accountTokenOrHost: ['oauth', 'delegated'],
  host: ['hostControl'],
  anyone: [],
} as const satisfies Record<string, NonNullable<ApiOperation['security']>>
export type CloudApiCaller = keyof typeof cloudApiCallers

type RequestPart = 'query' | 'body' | 'ifMatch' | 'idempotencyKey'

export interface CloudApiAccess<Caller extends CloudApiCaller = CloudApiCaller> {
  readonly caller: Caller
  readonly scope?: string
  readonly boundary?: 'organization' | 'organizationInBody' | 'host' | 'otherHost' | 'sameHost'
  readonly role?: Exclude<uplink.OrganizationRole, 'owner'>
}

interface CloudOperation extends Omit<ApiOperation, 'security' | 'scope' | 'role' | RequestPart>, Required<Pick<ApiOperation, RequestPart>> {
  access: CloudApiAccess
  maxBodyBytes: number
}

const MAX_BODY_BYTES: number = 256 * 1024
export const NO_BODY = z.undefined()
const NO_INPUT = { query: z.object({}), body: NO_BODY, maxBodyBytes: MAX_BODY_BYTES, ifMatch: 'none', idempotencyKey: 'none' } as const
const HOST_ITSELF = { caller: 'host', scope: uplink.HOST_CONTROL_SCOPE, boundary: 'sameHost' } as const

export const cloudApiOperations = {
  getAccount: {
    ...NO_INPUT, method: 'get', path: '/account', tag: 'Account', summary: 'Get the account with its organizations', access: { caller: 'person' },
    response: uplink.accountResponseSchema, status: 200,
  },
  completeOnboarding: {
    ...NO_INPUT, method: 'post', path: '/account/onboarding', tag: 'Account', summary: 'Record that the person completed the first steps',
    description: 'You can send the same request again: the first time stays.', access: { caller: 'person' }, status: 204,
  },
  getAccountSettings: {
    ...NO_INPUT, method: 'get', path: '/account/settings', tag: 'Account', summary: 'Get the settings of the person', access: { caller: 'personOrHost' },
    response: accountSettingsResponseSchema, status: 200, entityTag: true,
  },
  updateAccountSettings: {
    ...NO_INPUT, method: 'patch', path: '/account/settings', tag: 'Account', summary: 'Change some settings of the person',
    description: '`set` gives values. `reset` names the settings that go back to their default.', access: { caller: 'person' },
    body: accountSettingsPatchRequestSchema, maxBodyBytes: 2 * MAX_PERSONAL_SETTINGS_BYTES, response: accountSettingsResponseSchema, status: 200, ifMatch: 'required', entityTag: true,
  },
  clearAccountSettings: {
    ...NO_INPUT, method: 'delete', path: '/account/settings', tag: 'Account', summary: 'Delete the settings of the person',
    description: 'The answer is the new empty document. Its `generation` tells the other devices to delete their copies.', access: { caller: 'person' },
    response: accountSettingsResponseSchema, status: 200, entityTag: true,
  },
  getHostList: {
    ...NO_INPUT, method: 'get', path: '/account/hosts', tag: 'Account', summary: 'Get the host list that the devices of the person share', access: { caller: 'person' },
    response: accountHostListResponseSchema, status: 200, entityTag: true,
  },
  updateHostList: {
    ...NO_INPUT, method: 'patch', path: '/account/hosts', tag: 'Account', summary: 'Change some hosts of the host list',
    description: '`set` gives entries. `reset` names the entries to remove.', access: { caller: 'person' },
    body: accountHostListPatchRequestSchema, maxBodyBytes: 2 * HOST_LIST_MAX_BYTES, response: accountHostListResponseSchema, status: 200, ifMatch: 'required', entityTag: true,
  },
  getAgentProfile: {
    ...NO_INPUT, method: 'get', path: '/account/agent-profile', tag: 'Account', summary: 'Get the agent profile of the person', access: { caller: 'personOrHost' },
    response: accountAgentProfileResponseSchema, status: 200, entityTag: true,
  },
  updateAgentProfile: {
    ...NO_INPUT, method: 'patch', path: '/account/agent-profile', tag: 'Account', summary: 'Change some entries of the agent profile',
    description: '`set` gives entries. `reset` names the entries to remove.', access: { caller: 'personOrHost' },
    body: agentProfileEntriesWriteSchema, maxBodyBytes: 2 * AGENT_PROFILE_MAX_TOTAL_BYTES, response: accountAgentProfileResponseSchema, status: 200, ifMatch: 'optional', entityTag: true,
  },
  clearAgentProfile: {
    ...NO_INPUT, method: 'delete', path: '/account/agent-profile', tag: 'Account', summary: 'Delete the agent profile of the person',
    description: 'The answer is the new empty document. Its `generation` tells the other devices to delete their copies. The credentials of MCP servers are deleted too.', access: { caller: 'person' },
    response: accountAgentProfileResponseSchema, status: 200, entityTag: true,
  },

  listVaultCredentials: {
    ...NO_INPUT, method: 'get', path: '/vault/credentials', tag: 'Vault', summary: 'List the connections of the person',
    description: 'The list does not have the secrets.', access: { caller: 'personOrHost' },
    response: vault.vaultConnectionListSchema, status: 200,
  },
  createVaultCredential: {
    ...NO_INPUT, method: 'post', path: '/vault/credentials', tag: 'Vault', summary: 'Move a credential from a host to the account',
    description: 'The answer is 409 `credential_held` when the account has a credential with this key.', access: { caller: 'accountTokenOrHost' },
    body: vault.vaultUploadRequestSchema, response: vault.vaultConnectionSchema, status: 201, location: true, errors: [409],
  },
  deliverVaultCredential: {
    ...NO_INPUT, method: 'post', path: '/vault/credentials/:credentialKey/deliveries', tag: 'Vault', summary: 'Get the secret of a credential',
    description: 'The server gets a new access token first when the old one is almost at its end.', access: { caller: 'accountTokenOrHost' },
    body: vault.vaultDeliveryRequestSchema, response: vault.vaultDeliverySchema, status: 200, errors: [409],
  },
  deleteVaultCredential: {
    ...NO_INPUT, method: 'delete', path: '/vault/credentials/:credentialKey', tag: 'Vault', summary: 'Delete a connection',
    description: 'The answer is the same when there is no such connection.', access: { caller: 'person' }, status: 204,
  },
  saveVaultApiKey: {
    ...NO_INPUT, method: 'post', path: '/vault/api-keys', tag: 'Vault', summary: 'Check and save an API key',
    description: 'The new key replaces the credential of the same service.', access: { caller: 'person' },
    body: vault.vaultSaveKeyRequestSchema, response: vault.vaultConnectionSchema, status: 200, errors: [404],
  },
  startVaultSignIn: {
    ...NO_INPUT, method: 'post', path: '/vault/sign-ins', tag: 'Vault', summary: 'Start the sign-in to a service',
    description: 'The kind of the answer says what the person does next: open a page, give a key, or nothing.', access: { caller: 'person' },
    body: vault.vaultConnectRequestSchema, response: vault.vaultConnectResultSchema, status: 200, errors: [404, 502],
  },

  getHostDirectory: {
    ...NO_INPUT, method: 'get', path: '/host-directory', tag: 'Hosts', summary: 'Get the hosts and the organizations that the caller can reach', access: { caller: 'directoryReader' },
    response: uplink.directoryResponseSchema, status: 200,
  },
  createEnrollmentTicket: {
    ...NO_INPUT, method: 'post', path: '/enrollment-tickets', tag: 'Hosts', summary: 'Create a ticket that lets one host enroll',
    description: 'A ticket works one time and for a short time.', access: { caller: 'personOrHost', boundary: 'organizationInBody', role: 'member' },
    body: uplink.enrollmentTicketRequestSchema, response: uplink.enrollmentTicketResponseSchema, status: 201, errors: [404],
  },
  enrollHost: {
    ...NO_INPUT, method: 'post', path: '/hosts/enroll', tag: 'Hosts', summary: 'Enroll a host with a ticket',
    description: 'The ticket in the body is the credential. After this, the host gets its tokens with its own key.', access: { caller: 'anyone' },
    body: uplink.enrollHostRequestSchema, response: uplink.enrollHostResponseSchema, status: 200, errors: [401, 403, 409, 502],
  },
  createManagedHost: {
    ...NO_INPUT, method: 'post', path: '/hosts', tag: 'Hosts', summary: 'Create a cloud host for an organization',
    description: 'The host starts after the answer. Read its `managedState` in the host directory.', access: { caller: 'personOrHost', boundary: 'organizationInBody', role: 'member' },
    body: uplink.createManagedHostRequestSchema, response: uplink.createManagedHostResponseSchema, status: 201, idempotencyKey: 'required', errors: [404, 502],
  },
  updateHost: {
    ...NO_INPUT, method: 'patch', path: '/hosts/:hostId', tag: 'Hosts', summary: 'Change the name of a host', access: { caller: 'person', boundary: 'host', role: 'member' },
    body: uplink.updateHostRequestSchema, response: uplink.updateHostResponseSchema, status: 200,
  },
  deleteHost: {
    ...NO_INPUT, method: 'delete', path: '/hosts/:hostId', tag: 'Hosts', summary: 'Remove a host from the account or the organization',
    description: 'A cloud host with managed compute is deleted with its disk.', access: { caller: 'personOrHost', boundary: 'otherHost', role: 'admin' }, status: 204, errors: [502],
  },
  startHost: {
    ...NO_INPUT, method: 'post', path: '/hosts/:hostId/start', tag: 'Hosts', summary: 'Start a cloud host', access: { caller: 'personOrHost', boundary: 'host', role: 'member' },
    body: uplink.managedHostStartRequestSchema, response: uplink.managedHostLifecycleResponseSchema, status: 200, errors: [502],
  },
  stopHost: {
    ...NO_INPUT, method: 'post', path: '/hosts/:hostId/stop', tag: 'Hosts', summary: 'Stop a cloud host', access: { caller: 'personOrHost', boundary: 'otherHost', role: 'member' },
    response: uplink.managedHostLifecycleResponseSchema, status: 200, errors: [502],
  },
  restartHost: {
    ...NO_INPUT, method: 'post', path: '/hosts/:hostId/restart', tag: 'Hosts', summary: 'Restart a cloud host', access: { caller: 'personOrHost', boundary: 'otherHost', role: 'member' },
    response: uplink.managedHostLifecycleResponseSchema, status: 200, errors: [502],
  },
  getHostSpec: {
    ...NO_INPUT, method: 'get', path: '/hosts/:hostId/spec', tag: 'Hosts', summary: 'Get the size and the software of a cloud host', access: { caller: 'personOrHost', boundary: 'host', role: 'admin' },
    response: uplink.managedHostSpecResponseSchema, status: 200,
  },
  updateHostSpec: {
    ...NO_INPUT, method: 'patch', path: '/hosts/:hostId/spec', tag: 'Hosts', summary: 'Change the software or the idle time of a cloud host', access: { caller: 'personOrHost', boundary: 'otherHost', role: 'admin' },
    body: uplink.managedHostSpecChangeRequestSchema, response: uplink.managedHostSpecResponseSchema, status: 200, errors: [502],
  },

  getHostLink: {
    ...NO_INPUT, method: 'get', path: '/hosts/:hostId/link', tag: 'Host control', summary: 'Get the connection of the host to Solus Cloud', access: HOST_ITSELF,
    response: uplink.hostLinkResponseSchema, status: 200,
  },
  linkHost: {
    ...NO_INPUT, method: 'put', path: '/hosts/:hostId/link', tag: 'Host control', summary: 'Connect the host to Solus Cloud through a tunnel', access: HOST_ITSELF,
    body: uplink.linkHostRequestSchema, response: uplink.linkHostResponseSchema, status: 200, errors: [409, 502],
  },
  updateHostLink: {
    ...NO_INPUT, method: 'patch', path: '/hosts/:hostId/link', tag: 'Host control', summary: 'Set if Solus Cloud holds webhooks while the host is offline', access: HOST_ITSELF,
    body: uplink.updateHostLinkRequestSchema, response: uplink.hostLinkResponseSchema, status: 200, errors: [409],
  },
  unlinkHost: {
    ...NO_INPUT, method: 'delete', path: '/hosts/:hostId/link', tag: 'Host control', summary: 'Disconnect the host from Solus Cloud', access: HOST_ITSELF, status: 204,
  },
  drainHostWebhooks: {
    ...NO_INPUT, method: 'post', path: '/hosts/:hostId/hooks/drain', tag: 'Host control', summary: 'Send the held webhooks to the host now',
    description: 'The answer gives the number of requests that were lost, by webhook id.', access: HOST_ITSELF,
    response: uplink.hookDrainResponseSchema, status: 200, errors: [409],
  },
  setHostAddress: {
    ...NO_INPUT, method: 'put', path: '/hosts/:hostId/address', tag: 'Host control', summary: 'Set the HTTPS address of a personal host', access: HOST_ITSELF,
    body: uplink.hostAddressRequestSchema, status: 204,
  },
  reportHostActivity: {
    ...NO_INPUT, method: 'put', path: '/hosts/:hostId/activity', tag: 'Host control', summary: 'Report if the host has work', access: HOST_ITSELF,
    body: uplink.hostActivityReportSchema, status: 204,
  },
  reportLiveActivity: {
    ...NO_INPUT, method: 'post', path: '/hosts/:hostId/live-activities', tag: 'Host control', summary: 'Send the state of the agent work to a live activity on a phone', access: HOST_ITSELF,
    body: uplink.liveActivityReportSchema, status: 204,
  },
  getHostOrganizations: {
    ...NO_INPUT, method: 'get', path: '/hosts/:hostId/organizations', tag: 'Host control', summary: 'Get the owner and the organizations of the host, with their policies', access: HOST_ITSELF,
    response: uplink.hostOrganizationsResponseSchema, status: 200,
  },
  createHostDelegationToken: {
    ...NO_INPUT, method: 'post', path: '/hosts/:hostId/delegation-token', tag: 'Host control', summary: 'Get an access token to act for a person',
    description: 'The host must hold a delegation of the person.', access: HOST_ITSELF,
    body: uplink.hostDelegationTokenRequestSchema, response: uplink.hostDelegationTokenResponseSchema, status: 200,
  },
  listHostDelegations: {
    ...NO_INPUT, method: 'get', path: '/hosts/:hostId/delegations', tag: 'Host control', summary: 'List the persons that the host can act for', access: HOST_ITSELF,
    response: uplink.hostDelegationsResponseSchema, status: 200,
  },
  deleteHostDelegation: {
    ...NO_INPUT, method: 'delete', path: '/hosts/:hostId/delegations/:userId', tag: 'Host control', summary: 'Delete the delegation of a person', access: HOST_ITSELF, status: 204,
  },

  getOrganization: {
    ...NO_INPUT, method: 'get', path: '/organizations/:organizationId', tag: 'Organizations', summary: 'Get an organization with its settings', access: { caller: 'personOrHost', boundary: 'organization', role: 'member' },
    response: policies.organizationResponseSchema, status: 200, entityTag: true,
  },
  updateOrganization: {
    ...NO_INPUT, method: 'patch', path: '/organizations/:organizationId', tag: 'Organizations', summary: 'Change the name or the settings of an organization', access: { caller: 'personOrHost', boundary: 'organization', role: 'admin' },
    body: policies.updateOrganizationRequestSchema, response: policies.organizationResponseSchema, status: 200, ifMatch: 'required', entityTag: true,
  },
  getOrganizationDirectory: {
    ...NO_INPUT, method: 'get', path: '/organizations/:organizationId/directory', tag: 'Organizations', summary: 'Get the members and the teams of an organization', access: { caller: 'personOrHost', boundary: 'organization', role: 'member' },
    response: uplink.organizationDirectorySchema, status: 200,
  },

  getOrganizationPolicy: {
    ...NO_INPUT, method: 'get', path: '/organizations/:organizationId/policy', tag: 'Policies', summary: 'Get the policy of an organization', access: { caller: 'person', boundary: 'organization', role: 'member' },
    response: policies.organizationPolicyResponseSchema, status: 200, entityTag: true,
  },
  updateOrganizationPolicy: {
    ...NO_INPUT, method: 'put', path: '/organizations/:organizationId/policy', tag: 'Policies', summary: 'Replace the policy of an organization', access: { caller: 'person', boundary: 'organization', role: 'admin' },
    body: policies.policyWriteRequestSchema, response: policies.organizationPolicyResponseSchema, status: 200, ifMatch: 'required', entityTag: true,
  },
  listHostPolicies: {
    ...NO_INPUT, method: 'get', path: '/organizations/:organizationId/host-policies', tag: 'Policies', summary: 'List the host policies of an organization', access: { caller: 'person', boundary: 'organization', role: 'member' },
    response: policies.hostPolicyListSchema, status: 200,
  },
  createHostPolicy: {
    ...NO_INPUT, method: 'post', path: '/organizations/:organizationId/host-policies', tag: 'Policies', summary: 'Create a host policy', access: { caller: 'person', boundary: 'organization', role: 'admin' },
    body: policies.hostPolicyCreateRequestSchema, response: policies.hostPolicySummarySchema, status: 201, idempotencyKey: 'required', location: true, entityTag: true,
  },
  getHostPolicy: {
    ...NO_INPUT, method: 'get', path: '/organizations/:organizationId/host-policies/:policyId', tag: 'Policies', summary: 'Get a host policy', access: { caller: 'person', boundary: 'organization', role: 'member' },
    response: policies.hostPolicySummarySchema, status: 200, entityTag: true,
  },
  updateHostPolicy: {
    ...NO_INPUT, method: 'put', path: '/organizations/:organizationId/host-policies/:policyId', tag: 'Policies', summary: 'Replace the document of a host policy', access: { caller: 'person', boundary: 'organization', role: 'admin' },
    body: policies.policyWriteRequestSchema, response: policies.hostPolicySummarySchema, status: 200, ifMatch: 'required', entityTag: true,
  },
  deleteHostPolicy: {
    ...NO_INPUT, method: 'delete', path: '/organizations/:organizationId/host-policies/:policyId', tag: 'Policies', summary: 'Delete a host policy', access: { caller: 'person', boundary: 'organization', role: 'admin' }, status: 204,
  },
  listOrganizationHosts: {
    ...NO_INPUT, method: 'get', path: '/organizations/:organizationId/hosts', tag: 'Policies', summary: 'List the hosts of an organization with their host policies', access: { caller: 'person', boundary: 'organization', role: 'member' },
    response: policies.policyHostListSchema, status: 200,
  },
  assignHostPolicy: {
    ...NO_INPUT, method: 'put', path: '/organizations/:organizationId/hosts/:hostId/policy', tag: 'Policies', summary: 'Give a host policy to a host', access: { caller: 'person', boundary: 'organization', role: 'admin' },
    body: policies.hostPolicyAssignRequestSchema, response: policies.policyHostSchema, status: 200, errors: [409],
  },
  unassignHostPolicy: {
    ...NO_INPUT, method: 'delete', path: '/organizations/:organizationId/hosts/:hostId/policy', tag: 'Policies', summary: 'Remove the host policy of a host', access: { caller: 'person', boundary: 'organization', role: 'admin' }, status: 204,
  },

  listProjects: {
    ...NO_INPUT, method: 'get', path: '/organizations/:organizationId/projects', tag: 'Projects', summary: 'List the shared projects that the person can see', access: { caller: 'personOrHost', boundary: 'organization', role: 'member' },
    response: sharedProjectListSchema, status: 200,
  },
  createProject: {
    ...NO_INPUT, method: 'post', path: '/organizations/:organizationId/projects', tag: 'Projects', summary: 'Create a shared project', access: { caller: 'personOrHost', boundary: 'organization', role: 'member' },
    body: sharedProjectDraftSchema, response: sharedProjectSchema, status: 201, idempotencyKey: 'required', location: true, entityTag: true,
  },
  getProject: {
    ...NO_INPUT, method: 'get', path: '/organizations/:organizationId/projects/:projectId', tag: 'Projects', summary: 'Get a shared project', access: { caller: 'personOrHost', boundary: 'organization', role: 'member' },
    response: sharedProjectSchema, status: 200, entityTag: true,
  },
  updateProject: {
    ...NO_INPUT, method: 'put', path: '/organizations/:organizationId/projects/:projectId', tag: 'Projects', summary: 'Replace a shared project', access: { caller: 'personOrHost', boundary: 'organization', role: 'member' },
    body: sharedProjectDraftSchema, response: sharedProjectSchema, status: 200, ifMatch: 'required', entityTag: true,
  },
  deleteProject: {
    ...NO_INPUT, method: 'delete', path: '/organizations/:organizationId/projects/:projectId', tag: 'Projects', summary: 'Delete a shared project', access: { caller: 'personOrHost', boundary: 'organization', role: 'member' }, status: 204,
  },
  createKeptFolder: {
    ...NO_INPUT, method: 'post', path: '/organizations/:organizationId/projects/:projectId/kept-folders', tag: 'Projects', summary: 'Keep a folder of a shared project in Solus',
    description: 'Solus Cloud keeps the folder as a Git repository and adds it to the project. Only a person who can change the project can do this.',
    access: { caller: 'personOrHost', boundary: 'organization', role: 'member' },
    body: keptFolderCreateRequestSchema, response: keptFolderSchema, status: 201, idempotencyKey: 'required', errors: [404],
  },
  getKeptFolderAccess: {
    ...NO_INPUT, method: 'post', path: '/organizations/:organizationId/kept-folders/:keptFolderId/access', tag: 'Projects', summary: 'Get a short-lived Git remote of a kept folder',
    description: 'A person who can see the project gets the remote. The token is good for 15 minutes.',
    access: { caller: 'personOrHost', boundary: 'organization', role: 'member' },
    body: keptFolderAccessRequestSchema, response: keptFolderAccessSchema, status: 200, errors: [404, 503],
  },

  getInsightsSummary: {
    ...NO_INPUT, method: 'get', path: '/organizations/:organizationId/insights/summary', tag: 'Organization insights', summary: 'Get the totals of the agent turns in a time window', access: { caller: 'person', boundary: 'organization', role: 'member' },
    query: organizationInsightsFilterSchema, response: organizationInsightsSummarySchema, status: 200,
  },
  listInsightTurns: {
    ...NO_INPUT, method: 'get', path: '/organizations/:organizationId/insights/turns', tag: 'Organization insights', summary: 'List the agent turns in a time window', access: { caller: 'person', boundary: 'organization', role: 'member' },
    query: organizationInsightsPageRequestSchema, response: organizationInsightsPageSchema, status: 200,
  },
  getInsightTurn: {
    ...NO_INPUT, method: 'get', path: '/organizations/:organizationId/insights/turns/:turnId', tag: 'Organization insights', summary: 'Get one agent turn with all its steps', access: { caller: 'person', boundary: 'organization', role: 'member' },
    response: organizationInsightsTurnDetailSchema, status: 200,
  },

  setAppAccess: {
    ...NO_INPUT, method: 'put', path: '/apps/:appId/access', tag: 'Published apps', summary: 'Set who can open a published app', access: { caller: 'accountTokenOrHost' },
    body: publishedApps.publishedAppAccessRequestSchema, response: appSignInSchema, status: 200, errors: [409],
  },
  deleteAppAccess: {
    ...NO_INPUT, method: 'delete', path: '/apps/:appId/access', tag: 'Published apps', summary: 'Stop the sign-in to a published app', access: { caller: 'accountTokenOrHost' }, status: 204,
  },
  getAppMachine: {
    ...NO_INPUT, method: 'get', path: '/apps/:appId/machine', tag: 'Published apps', summary: 'Get if a published app has a machine', access: { caller: 'accountTokenOrHost' },
    response: publishedApps.publishedAppMachineStateSchema, status: 200,
  },
  startAppMachine: {
    ...NO_INPUT, method: 'put', path: '/apps/:appId/machine', tag: 'Published apps', summary: 'Start the machine of a published app, or change its settings', access: { caller: 'accountTokenOrHost' },
    body: publishedApps.publishedAppMachineRequestSchema, maxBodyBytes: 8 * MAX_BODY_BYTES, response: publishedApps.publishedAppMachineSchema, status: 200, errors: [409, 502],
  },
  deleteAppMachine: {
    ...NO_INPUT, method: 'delete', path: '/apps/:appId/machine', tag: 'Published apps', summary: 'Delete the machine of a published app', access: { caller: 'accountTokenOrHost' }, status: 204, errors: [502],
  },
  sleepAppMachine: {
    ...NO_INPUT, method: 'post', path: '/apps/:appId/machine/sleep', tag: 'Published apps', summary: 'Put the machine of a published app to sleep', access: { caller: 'accountTokenOrHost' }, status: 204, errors: [502],
  },
  exchangeAppEntry: {
    ...NO_INPUT, method: 'post', path: '/apps/entry', tag: 'Published apps', summary: 'Exchange the code of a visitor for the identity and the role of the visitor',
    description: 'The published app sends this request. The code and its PKCE verifier are the credential.', access: { caller: 'anyone' },
    body: appSignInEntryRequestSchema, response: appSignInEntrySchema, status: 200, errors: [403],
  },

  getOpenApiDocument: {
    ...NO_INPUT, method: 'get', path: '/cloud-openapi.json', tag: 'Meta', summary: 'Get the OpenAPI document of this API',
    responseType: 'application/json', status: 200, access: { caller: 'anyone' },
  },
} as const satisfies Record<string, CloudOperation>
export type CloudApiOperation = keyof typeof cloudApiOperations
