# API routes

Two generated contracts share the `/v1` paths. See [README](README.md) for the rules that apply to both.

## Solus API

Contract: [openapi.json](openapi.json). Source: `packages/contracts/src/solus-api/operations.ts`.

| Tag | Method | Path | Operation | Summary |
| --- | --- | --- | --- | --- |
| Insights | GET | `/v1/insights` | `listInsights` | List the measurements of agent turns, newest first |
| Insights | GET | `/v1/insights/{insightId}` | `getInsight` | Get the measurements of one agent turn with all its steps |
| Links | GET | `/v1/sessions/{sessionId}/links` | `listSessionLinks` | List the links of a session |
| Links | POST | `/v1/links` | `createLink` | Link an issue or a session to an item |
| Links | DELETE | `/v1/links/{linkId}` | `deleteLink` | Delete a link |
| Meta | GET | `/v1/openapi.json` | `getOpenApiDocument` | Get the OpenAPI document of this API |
| Notifications | GET | `/v1/me/notifications` | `listMyNotifications` | List the notifications of the caller, newest event first |
| Notifications | GET | `/v1/me/notifications/count` | `countMyNotifications` | Count the open notifications of the caller |
| Notifications | GET | `/v1/me/notifications/{notificationId}` | `getMyNotification` | Get a notification with its events |
| Notifications | PATCH | `/v1/me/notifications/{notificationId}` | `updateMyNotification` | Mark a notification as read or done, or remove the mark |
| Notifications | POST | `/v1/me/notifications/{notificationId}/actions` | `runMyNotificationAction` | Run an action of a notification from an app |
| Session admissions | PUT | `/v1/session-admissions/{sessionId}` | `admitSession` | Let a host run a new session of the organization |
| Session admissions | POST | `/v1/session-admissions/{sessionId}/turns` | `admitSessionTurn` | Report that a person sent a prompt to a session |
| Sessions | GET | `/v1/sessions` | `listSessions` | List sessions, newest first |
| Sessions | GET | `/v1/sessions/search` | `searchSessions` | Search sessions by their names and messages, best match first |
| Sessions | GET | `/v1/sessions/{sessionId}` | `getSession` | Get a session |
| Sessions | PATCH | `/v1/sessions/{sessionId}` | `updateSession` | Change the state of a session, or move it to the organization |
| Sessions | GET | `/v1/sessions/{sessionId}/messages` | `listSessionMessages` | List the text messages of a session, oldest first |
| Sessions | GET | `/v1/sessions/{sessionId}/turns/{turnIndex}/diff` | `getSessionTurnDiff` | Get the file changes of one turn |
| Works | GET | `/v1/works` | `listWorks` | List works, newest first |
| Works | POST | `/v1/works` | `createWork` | Create a work |
| Works | GET | `/v1/works/search` | `searchWorks` | Search works by their title and content, best match first |
| Works | GET | `/v1/works/{workId}` | `getWork` | Get a work with its content |
| Works | PATCH | `/v1/works/{workId}` | `updateWork` | Change the title or the content of a work |
| Works | DELETE | `/v1/works/{workId}` | `deleteWork` | Delete a work |
| Works | POST | `/v1/works/{workId}/review-requests` | `requestWorkReview` | Ask members of the organization to review a work |

The API has no task record routes. GitHub and Jira own every task
([tasks](../tasks.md)), and the API stores only what Solus attaches to a task.
`POST /v1/links` links a task or a session to another record; a task is named by
its task key. `DELETE /v1/links/{linkId}` removes a link: its id is in
`listSessionLinks` and in the answer of `createLink`.

## Solus Cloud account API

Contract: [cloud-openapi.json](cloud-openapi.json). Source: `packages/contracts/src/cloud-api/operations.ts`.

| Tag | Method | Path | Operation | Summary |
| --- | --- | --- | --- | --- |
| Account | GET | `/v1/account` | `getAccount` | Get the account with its organizations |
| Account | POST | `/v1/account/onboarding` | `completeOnboarding` | Record that the person completed the first steps |
| Account | GET | `/v1/account/settings` | `getAccountSettings` | Get the settings of the person |
| Account | PATCH | `/v1/account/settings` | `updateAccountSettings` | Change some settings of the person |
| Account | DELETE | `/v1/account/settings` | `clearAccountSettings` | Delete the settings of the person |
| Account | GET | `/v1/account/hosts` | `getHostList` | Get the host list that the devices of the person share |
| Account | PATCH | `/v1/account/hosts` | `updateHostList` | Change some hosts of the host list |
| Account | GET | `/v1/account/agent-profile` | `getAgentProfile` | Get the agent profile of the person |
| Account | PATCH | `/v1/account/agent-profile` | `updateAgentProfile` | Change some entries of the agent profile |
| Account | DELETE | `/v1/account/agent-profile` | `clearAgentProfile` | Delete the agent profile of the person |
| Host control | GET | `/v1/hosts/{hostId}/link` | `getHostLink` | Get the connection of the host to Solus Cloud |
| Host control | PUT | `/v1/hosts/{hostId}/link` | `linkHost` | Connect the host to Solus Cloud through a tunnel |
| Host control | PATCH | `/v1/hosts/{hostId}/link` | `updateHostLink` | Set if Solus Cloud holds webhooks while the host is offline |
| Host control | DELETE | `/v1/hosts/{hostId}/link` | `unlinkHost` | Disconnect the host from Solus Cloud |
| Host control | POST | `/v1/hosts/{hostId}/hooks/drain` | `drainHostWebhooks` | Send the held webhooks to the host now |
| Host control | PUT | `/v1/hosts/{hostId}/address` | `setHostAddress` | Set the HTTPS address of a personal host |
| Host control | PUT | `/v1/hosts/{hostId}/activity` | `reportHostActivity` | Report if the host has work |
| Host control | POST | `/v1/hosts/{hostId}/live-activities` | `reportLiveActivity` | Send the state of the agent work to a live activity on a phone |
| Host control | GET | `/v1/hosts/{hostId}/organizations` | `getHostOrganizations` | Get the owner and the organizations of the host, with their policies |
| Host control | POST | `/v1/hosts/{hostId}/delegation-token` | `createHostDelegationToken` | Get an access token to act for a person |
| Host control | GET | `/v1/hosts/{hostId}/delegations` | `listHostDelegations` | List the persons that the host can act for |
| Host control | DELETE | `/v1/hosts/{hostId}/delegations/{userId}` | `deleteHostDelegation` | Delete the delegation of a person |
| Host control | GET | `/v1/hosts/{hostId}/run-signals` | `streamHostSignals` | Wait for runs |
| Host control | POST | `/v1/hosts/{hostId}/runs/claim` | `claimRuns` | Take the runs that wait for the host |
| Host control | POST | `/v1/hosts/{hostId}/runs/{runId}/events` | `reportRunEvents` | Report the acceptance, the progress, and the end of a run |
| Hosts | GET | `/v1/host-directory` | `getHostDirectory` | Get the hosts and the organizations that the caller can reach |
| Hosts | POST | `/v1/enrollment-tickets` | `createEnrollmentTicket` | Create a ticket that lets one host enroll |
| Hosts | POST | `/v1/hosts/enroll` | `enrollHost` | Enroll a host with a ticket |
| Hosts | POST | `/v1/hosts` | `createManagedHost` | Create a cloud host for an organization |
| Hosts | PATCH | `/v1/hosts/{hostId}` | `updateHost` | Change the name of a host |
| Hosts | DELETE | `/v1/hosts/{hostId}` | `deleteHost` | Remove a host from the account or the organization |
| Hosts | POST | `/v1/hosts/{hostId}/start` | `startHost` | Start a cloud host |
| Hosts | POST | `/v1/hosts/{hostId}/stop` | `stopHost` | Stop a cloud host |
| Hosts | POST | `/v1/hosts/{hostId}/restart` | `restartHost` | Restart a cloud host |
| Hosts | POST | `/v1/hosts/{hostId}/keep` | `keepHost` | Keep a machine that Solus made for a service |
| Hosts | GET | `/v1/hosts/{hostId}/spec` | `getHostSpec` | Get the size and the software of a cloud host |
| Hosts | PATCH | `/v1/hosts/{hostId}/spec` | `updateHostSpec` | Change the software or the idle time of a cloud host |
| Meta | GET | `/v1/cloud-openapi.json` | `getOpenApiDocument` | Get the OpenAPI document of this API |
| Organization insights | GET | `/v1/organizations/{organizationId}/insights/summary` | `getInsightsSummary` | Get the totals of the agent turns in a time window |
| Organization insights | GET | `/v1/organizations/{organizationId}/insights/turns` | `listInsightTurns` | List the agent turns in a time window |
| Organization insights | GET | `/v1/organizations/{organizationId}/insights/turns/{turnId}` | `getInsightTurn` | Get one agent turn with all its steps |
| Organizations | GET | `/v1/organizations/{organizationId}` | `getOrganization` | Get an organization with its settings |
| Organizations | PATCH | `/v1/organizations/{organizationId}` | `updateOrganization` | Change the name or the settings of an organization |
| Organizations | GET | `/v1/organizations/{organizationId}/directory` | `getOrganizationDirectory` | Get the members and the teams of an organization |
| Policies | GET | `/v1/organizations/{organizationId}/policy` | `getOrganizationPolicy` | Get the policy of an organization |
| Policies | PUT | `/v1/organizations/{organizationId}/policy` | `updateOrganizationPolicy` | Replace the policy of an organization |
| Policies | GET | `/v1/organizations/{organizationId}/host-policies` | `listHostPolicies` | List the host policies of an organization |
| Policies | POST | `/v1/organizations/{organizationId}/host-policies` | `createHostPolicy` | Create a host policy |
| Policies | GET | `/v1/organizations/{organizationId}/host-policies/{policyId}` | `getHostPolicy` | Get a host policy |
| Policies | PUT | `/v1/organizations/{organizationId}/host-policies/{policyId}` | `updateHostPolicy` | Replace the document of a host policy |
| Policies | DELETE | `/v1/organizations/{organizationId}/host-policies/{policyId}` | `deleteHostPolicy` | Delete a host policy |
| Policies | GET | `/v1/organizations/{organizationId}/hosts` | `listOrganizationHosts` | List the hosts of an organization with their host policies |
| Policies | PUT | `/v1/organizations/{organizationId}/hosts/{hostId}/policy` | `assignHostPolicy` | Give a host policy to a host |
| Policies | DELETE | `/v1/organizations/{organizationId}/hosts/{hostId}/policy` | `unassignHostPolicy` | Remove the host policy of a host |
| Projects | GET | `/v1/organizations/{organizationId}/projects` | `listProjects` | List the shared projects that the person can see |
| Projects | POST | `/v1/organizations/{organizationId}/projects` | `createProject` | Create a shared project |
| Projects | GET | `/v1/organizations/{organizationId}/projects/{projectId}` | `getProject` | Get a shared project |
| Projects | PUT | `/v1/organizations/{organizationId}/projects/{projectId}` | `updateProject` | Replace a shared project |
| Projects | DELETE | `/v1/organizations/{organizationId}/projects/{projectId}` | `deleteProject` | Delete a shared project |
| Published apps | PUT | `/v1/apps/{appId}/access` | `setAppAccess` | Set who can open a published app |
| Published apps | DELETE | `/v1/apps/{appId}/access` | `deleteAppAccess` | Stop the sign-in to a published app |
| Published apps | GET | `/v1/apps/{appId}/machine` | `getAppMachine` | Get if a published app has a machine |
| Published apps | PUT | `/v1/apps/{appId}/machine` | `startAppMachine` | Start the machine of a published app, or change its settings |
| Published apps | DELETE | `/v1/apps/{appId}/machine` | `deleteAppMachine` | Delete the machine of a published app |
| Published apps | POST | `/v1/apps/{appId}/machine/sleep` | `sleepAppMachine` | Put the machine of a published app to sleep |
| Published apps | POST | `/v1/apps/entry` | `exchangeAppEntry` | Exchange the code of a visitor for the identity and the role of the visitor |
| Runs | POST | `/v1/runs` | `startRun` | Start work in a new session or in a session that the service has |
| Runs | GET | `/v1/runs` | `listRuns` | List the runs of an installation, newest first |
| Runs | GET | `/v1/runs/{runId}` | `getRun` | Get a run |
| Runs | POST | `/v1/runs/{runId}/cancel` | `cancelRun` | Stop a run |
| Runs | GET | `/v1/runs/{runId}/events` | `streamRunEvents` | Follow a run |
| Runs | GET | `/v1/runs/{runId}/trace` | `getRunTrace` | Get the trace of a run |
| Services | GET | `/v1/organizations/{organizationId}/services` | `listServices` | List the services that an organization registered |
| Services | POST | `/v1/organizations/{organizationId}/services` | `createService` | Register a service |
| Services | GET | `/v1/organizations/{organizationId}/services/{serviceId}` | `getService` | Get a service |
| Services | PATCH | `/v1/organizations/{organizationId}/services/{serviceId}` | `updateService` | Change the name or the addresses of a service |
| Services | DELETE | `/v1/organizations/{organizationId}/services/{serviceId}` | `deleteService` | Delete a service and revoke each installation of it |
| Services | POST | `/v1/organizations/{organizationId}/services/{serviceId}/client-secret` | `rotateServiceClientSecret` | Make a new client secret for a service |
| Services | POST | `/v1/organizations/{organizationId}/services/{serviceId}/signing-secret` | `rotateServiceSigningSecret` | Make a new signing secret for a service |
| Services | GET | `/v1/organizations/{organizationId}/service-installations` | `listServiceInstallations` | List the installations in an organization that the person can see |
| Services | GET | `/v1/organizations/{organizationId}/service-installations/{installationId}` | `getServiceInstallation` | Get an installation |
| Services | PATCH | `/v1/organizations/{organizationId}/service-installations/{installationId}` | `updateServiceInstallation` | Change what a service can do in an installation |
| Services | DELETE | `/v1/organizations/{organizationId}/service-installations/{installationId}` | `revokeServiceInstallation` | Revoke an installation |
| Vault | GET | `/v1/vault/credentials` | `listVaultCredentials` | List the connections of the person |
| Vault | POST | `/v1/vault/credentials` | `createVaultCredential` | Move a credential from a host to the account |
| Vault | POST | `/v1/vault/credentials/{credentialKey}/deliveries` | `deliverVaultCredential` | Get the secret of a credential |
| Vault | DELETE | `/v1/vault/credentials/{credentialKey}` | `deleteVaultCredential` | Delete a connection |
| Vault | POST | `/v1/vault/api-keys` | `saveVaultApiKey` | Check and save an API key |
| Vault | POST | `/v1/vault/sign-ins` | `startVaultSignIn` | Start the sign-in to a service |
