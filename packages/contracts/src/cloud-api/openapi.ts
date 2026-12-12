import * as agentProfile from '../agent-profile'
import * as apps from '../app-deployments'
import { appCallerUserSchema } from '../apps'
import { atlassianApiTokenCredentialSchema } from '../atlassian-api-token'
import * as hostList from '../host-list'
import { hostRouteSchema } from '../host-routes'
import * as keptFolders from '../kept-folders'
import * as integrations from '../integration-types'
import { oauthClientSchema, oauthTokenSchema } from '../integrations/oauth-protocol'
import { notificationAlertSchema } from '../notifications'
import { apiOpenApiDocument, type OpenApiDocument } from '../openapi-document'
import * as insights from '../organization-insights'
import { policyDocumentFields } from '../policy'
import * as policies from '../policy-api'
import { problemCodeSchema, problemFieldErrorSchema, problemSchema } from '../problem'
import { projectBadgeSchema } from '../project-badge'
import * as publishedApps from '../published-apps'
import { seatProviderSchema } from '../seats'
import * as settings from '../settings'
import * as projects from '../shared-projects'
import { shareNamedSubjectSchema } from '../sharing'
import { pageCursorSchema, pageLimitSchema } from '../solus-api/queries'
import { workspaceInsightAttributesSchema, workspaceInsightEventSchema, workspaceInsightSpanSchema } from '../solus-api/schemas'
import { issueSourceSchema } from '../task-sources'
import { agentIdSchema } from '../types'
import * as uplink from '../uplink'
import * as vault from '../vault'
import { cloudApiErrorCodeSchema } from './errors'
import { NO_BODY, cloudApiCallers, cloudApiOperations, type CloudApiAccess } from './operations'
import { cloudApiPathParameters } from './path-parameters'

const components = {
  Account: uplink.accountResponseSchema,
  AccountOrganization: uplink.accountOrganizationSchema,
  AccountSettings: settings.accountSettingsResponseSchema,
  AgentActivity: uplink.agentActivityRowSchema,
  AgentActivityCard: uplink.agentActivityCardSchema,
  AgentId: agentIdSchema,
  AgentProfile: agentProfile.accountAgentProfileResponseSchema,
  AgentProfileEntries: agentProfile.agentProfileSchema,
  AgentProfileProvider: seatProviderSchema,
  AgentProfileEntry: agentProfile.agentProfileEntrySchema,
  AppAccessRequest: publishedApps.publishedAppAccessRequestSchema,
  AppAccessSubject: apps.appAccessSubjectSchema,
  AppEntry: apps.appSignInEntrySchema,
  AppEntryRequest: apps.appSignInEntryRequestSchema,
  AppMachine: publishedApps.publishedAppMachineSchema,
  AppMachineRequest: publishedApps.publishedAppMachineRequestSchema,
  AppMachineState: publishedApps.publishedAppMachineStateSchema,
  AppSignIn: apps.appSignInSchema,
  AppUser: appCallerUserSchema,
  AssignHostPolicy: policies.hostPolicyAssignRequestSchema,
  AtlassianApiToken: atlassianApiTokenCredentialSchema,
  AtlassianDelivery: vault.atlassianDeliverySchema,
  CreateEnrollmentTicket: uplink.enrollmentTicketRequestSchema,
  CreateHostDelegationToken: uplink.hostDelegationTokenRequestSchema,
  CreateHostPolicy: policies.hostPolicyCreateRequestSchema,
  CreateManagedHost: uplink.createManagedHostRequestSchema,
  CreateVaultCredential: vault.vaultUploadRequestSchema,
  CredentialRef: vault.credentialRefSchema,
  DeliverVaultCredential: vault.vaultDeliveryRequestSchema,
  DirectoryHost: uplink.directoryHostSchema,
  DirectoryWorkspace: uplink.directoryWorkspaceSchema,
  EnrollHost: uplink.enrollHostRequestSchema,
  EnrolledHost: uplink.enrollHostResponseSchema,
  EnrollmentTicket: uplink.enrollmentTicketResponseSchema,
  GithubDelivery: vault.githubDeliverySchema,
  Host: uplink.updateHostResponseSchema,
  HostActivity: uplink.hostActivityReportSchema,
  HostAddress: uplink.hostAddressRequestSchema,
  HostDelegation: uplink.hostDelegationSchema,
  HostDelegationList: uplink.hostDelegationsResponseSchema,
  HostDelegationToken: uplink.hostDelegationTokenResponseSchema,
  HostDirectory: uplink.directoryResponseSchema,
  HostLifecycle: uplink.managedHostLifecycleSchema,
  HostLifecycleState: uplink.managedHostLifecycleResponseSchema,
  HostOperatingSystem: uplink.hostOperatingSystemSchema,
  HostLink: uplink.hostLinkResponseSchema,
  HostList: hostList.accountHostListResponseSchema,
  HostListEntries: hostList.hostListSchema,
  HostListing: hostList.hostListingSchema,
  HostOrganization: uplink.hostOrganizationSchema,
  HostOrganizations: uplink.hostOrganizationsResponseSchema,
  HostPolicy: policies.hostPolicySummarySchema,
  HostPolicyList: policies.hostPolicyListSchema,
  HostPublicKey: uplink.hostPublicJwkSchema,
  HostRegistration: uplink.hostRegistrationSchema,
  HostRoute: hostRouteSchema,
  HostRules: uplink.hostRulesSchema,
  HostSpec: uplink.managedHostSpecResponseSchema,
  HostSpecRequest: uplink.managedHostSpecRequestSchema,
  HostTunnel: uplink.hostTunnelSchema,
  HostWebhookDrain: uplink.hookDrainResponseSchema,
  InsightAttributes: workspaceInsightAttributesSchema,
  InsightChoice: insights.organizationInsightsChoiceSchema,
  InsightEvent: workspaceInsightEventSchema,
  InsightGap: insights.organizationInsightsGapSchema,
  InsightsSummary: insights.organizationInsightsSummarySchema,
  InsightSpan: workspaceInsightSpanSchema,
  InsightTurn: insights.organizationInsightsTurnSchema,
  InsightTurnDetail: insights.organizationInsightsTurnDetailSchema,
  InsightTurnPage: insights.organizationInsightsPageSchema,
  InsightTurnStatus: insights.organizationInsightsTurnStatusSchema,
  InsightsVisibility: policies.insightsVisibilitySchema,
  IntegrationAuth: integrations.integrationAuthSchema,
  IntegrationBearerAuth: integrations.bearerAuthSchema,
  IntegrationNoAuth: integrations.noAuthSchema,
  IntegrationOAuth: integrations.oauthAuthSchema,
  IssueSource: issueSourceSchema,
  KeyScheme: integrations.keySchemeSchema,
  KeyMaterial: vault.keyMaterialSchema,
  LinearDelivery: vault.linearDeliverySchema,
  LinkedHost: uplink.linkHostResponseSchema,
  LinkHost: uplink.linkHostRequestSchema,
  LiveActivity: uplink.liveActivityReportSchema,
  MachineKind: uplink.machineKindSchema,
  ManagedHost: uplink.createManagedHostResponseSchema,
  ManagedHostCatalog: uplink.managedHostCatalogSchema,
  ManagedHostSize: uplink.managedHostSizeSchema,
  McpDelivery: vault.mcpDeliverySchema,
  McpOAuthClient: oauthClientSchema,
  McpOAuthMaterial: vault.mcpOAuthMaterialSchema,
  McpOAuthToken: oauthTokenSchema,
  McpRef: vault.mcpRefSchema,
  ModelSelection: settings.modelSelectionSchema,
  NamedSubject: shareNamedSubjectSchema,
  NotificationAlert: notificationAlertSchema,
  Organization: policies.organizationResponseSchema,
  OrganizationDirectory: uplink.organizationDirectorySchema,
  OrganizationHost: policies.policyHostSchema,
  OrganizationHostList: policies.policyHostListSchema,
  OrganizationHostRules: policies.organizationHostRulesSchema,
  OrganizationMember: uplink.directoryMemberSchema,
  OrganizationPolicy: policies.organizationPolicyResponseSchema,
  OrganizationRole: uplink.organizationRoleSchema,
  OrganizationTeam: uplink.directoryTeamSchema,
  PermissionMode: settings.permissionModeSchema,
  PersonalSettings: settings.personalSettingsDocumentSchema,
  PolicyDocument: policyDocumentFields.meta({ description: 'What a policy locks and limits. An organization policy has no `host` part.' }),
  Problem: problemSchema.extend({ code: cloudApiErrorCodeSchema.meta({ description: problemCodeSchema.description }) })
    .meta({ description: problemSchema.description }),
  ProblemFieldError: problemFieldErrorSchema,
  KeptFolder: keptFolders.keptFolderSchema,
  KeptFolderAccess: keptFolders.keptFolderAccessSchema,
  KeptFolderAccessRequest: keptFolders.keptFolderAccessRequestSchema,
  KeptFolderCreateRequest: keptFolders.keptFolderCreateRequestSchema,
  Project: projects.sharedProjectSchema,
  ProjectBadge: projectBadgeSchema,
  ProjectDraft: projects.sharedProjectDraftSchema,
  ProjectList: projects.sharedProjectListSchema,
  ProjectMcpServer: projects.projectMcpServerSchema,
  ProjectRepository: projects.projectRepositorySchema,
  ProjectSetup: projects.projectSetupSchema,
  ProjectVisibility: projects.projectVisibilitySchema,
  ProjectNaming: settings.PERSONAL_SETTING_SCHEMAS.codebaseNaming,
  RateLimitBehavior: settings.PERSONAL_SETTING_SCHEMAS.rateLimitBehavior,
  ReasoningEffort: settings.reasoningEffortSchema,
  RemoteIntegrationAuth: integrations.remoteIntegrationAuthSchema,
  SaveVaultApiKey: vault.vaultSaveKeyRequestSchema,
  SidebarRowChoices: settings.sidebarRowChoicesSchema,
  SourceControlWriting: settings.PERSONAL_SETTING_SCHEMAS.sourceControlWriting,
  StartHost: uplink.managedHostStartRequestSchema,
  StartVaultSignIn: vault.vaultConnectRequestSchema,
  UpdateAccountSettings: settings.accountSettingsPatchRequestSchema,
  UpdateAgentProfile: agentProfile.agentProfileEntriesWriteSchema,
  UpdateHost: uplink.updateHostRequestSchema,
  UpdateHostLink: uplink.updateHostLinkRequestSchema,
  UpdateHostList: hostList.accountHostListPatchRequestSchema,
  UpdateHostSpec: uplink.managedHostSpecChangeRequestSchema,
  UpdateOrganization: policies.updateOrganizationRequestSchema,
  VaultConnection: vault.vaultConnectionSchema,
  VaultConnectionList: vault.vaultConnectionListSchema,
  VaultDelivery: vault.vaultDeliverySchema,
  VaultSignIn: vault.vaultConnectResultSchema,
  WorkerModelSelection: settings.workerModelSelectionSchema,
  WorktreeBranchNaming: settings.PERSONAL_SETTING_SCHEMAS.worktreeBranchNaming,
  WritePolicy: policies.policyWriteRequestSchema,
}

const documentedAccess = ({ caller, scope, role }: CloudApiAccess) => ({ security: cloudApiCallers[caller], scope, role })

export function cloudApiOpenApi(): OpenApiDocument {
  return apiOpenApiDocument({
    info: {
      title: 'Solus Cloud API', version: '1.0.0',
      description: 'Read and change the account of a person: the organizations, hosts, policies, shared projects, connections, and published apps. Solus Cloud serves this API and the Solus API at the same address.',
    },
    servers: [{ url: 'https://app.solus.sh', description: 'Solus Cloud' }],
    tags: [
      { name: 'Account', description: 'The account of the person, and the documents that the devices of the person share.' },
      { name: 'Vault', description: 'The connections of the person to other services. Solus Cloud keeps their credentials.' },
      { name: 'Hosts', description: 'The computers and the cloud machines that run agents.' },
      { name: 'Host control', description: 'What a host sends about itself. Only that host can use these operations.' },
      { name: 'Organizations', description: 'An organization with its members and teams.' },
      { name: 'Policies', description: 'What an organization locks and limits for its sessions and its hosts.' },
      { name: 'Projects', description: 'The projects that the members of an organization share.' },
      { name: 'Organization insights', description: 'Measurements of the agent turns of an organization.' },
      { name: 'Published apps', description: 'The apps that a person publishes to Solus Cloud.' },
      { name: 'Meta', description: 'The description of this API.' },
    ],
    pathPrefix: '/v1',
    operations: Object.fromEntries(Object.entries(cloudApiOperations).map(([operationId, { access, body, ...operation }]) => [
      operationId, { ...operation, ...documentedAccess(access), ...(body !== NO_BODY && { body }) },
    ])),
    components,
    pathParameters: cloudApiPathParameters,
    queryParameters: { Limit: pageLimitSchema, Cursor: pageCursorSchema },
    securitySchemes: {
      oauth: {
        type: 'oauth2',
        description: 'OAuth 2.1 at Solus Cloud with PKCE. Ask for the resource `urn:solus:account`.',
        flows: {
          authorizationCode: {
            authorizationUrl: 'https://app.solus.sh/api/auth/oauth2/authorize',
            tokenUrl: 'https://app.solus.sh/api/auth/oauth2/token',
            refreshUrl: 'https://app.solus.sh/api/auth/oauth2/token',
            scopes: { openid: 'Identify the person.', profile: 'Read the name and the picture of the person.', email: 'Read the email address of the person.', offline_access: 'Get a refresh token.' },
          },
        },
      },
      session: { type: 'apiKey', in: 'cookie', name: '__Host-solus.session_token', description: 'The browser session of the person. A request that changes something must come from the origin of Solus Cloud.' },
      delegated: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'The access token of a host that acts for a person, for the resource `urn:solus:account`. Get it with `createHostDelegationToken`.' },
      hostControl: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'The access token of a host for itself, for the resource `urn:solus:control`. The host gets it at the token endpoint with a signed client assertion.' },
    },
    defaultSecurity: ['oauth'],
  })
}
