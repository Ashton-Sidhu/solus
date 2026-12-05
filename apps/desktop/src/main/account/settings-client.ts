import { settingsCloudRequests, type SettingsCloudRequests } from '@solus/client-core/settings-requests'
import { organizationInsightsRequests, type OrganizationInsightsRequests } from '@solus/client-core/organization-insights-requests'
import type { CloudRequester } from './uplink-client'

export function desktopSettingsRequests(client: CloudRequester & { readonly isSignedIn: boolean }): SettingsCloudRequests {
  return settingsCloudRequests(async (request) => {
    if (!client.isSignedIn) return 'signed-out'
    return client.cloudRequest(request.path, {
      method: request.method,
      headers: request.body ? { 'content-type': 'application/json' } : {},
      body: request.body ? JSON.stringify(request.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    })
  })
}

export function desktopOrganizationInsightsRequests(client: CloudRequester & { readonly isSignedIn: boolean }): OrganizationInsightsRequests {
  return organizationInsightsRequests(async (path) => {
    if (!client.isSignedIn) return 'signed-out'
    return client.cloudRequest(path, { method: 'GET', signal: AbortSignal.timeout(15_000) })
  })
}
