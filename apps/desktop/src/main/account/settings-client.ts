import { settingsCloudRequests, type SettingsCloudRequests } from '@solus/client-core/settings-requests'
import { organizationInsightsRequests, type OrganizationInsightsRequests } from '@solus/client-core/organization-insights-requests'
import type { CloudRequester } from './uplink-client'

/**
 * The account settings and organization settings calls (plans/018 §4), made by
 * main because main holds the account session. The renderer receives decoded
 * results through five narrow IPC methods, never the token and never a general
 * authenticated fetch.
 */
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

/** An organization's Insights, read by main with the account session; the renderer gets decoded results only. */
export function desktopOrganizationInsightsRequests(client: CloudRequester & { readonly isSignedIn: boolean }): OrganizationInsightsRequests {
  return organizationInsightsRequests(async (path) => {
    if (!client.isSignedIn) return 'signed-out'
    return client.cloudRequest(path, { method: 'GET', signal: AbortSignal.timeout(15_000) })
  })
}
