import { solusApiId } from '@solus/contracts/uplink'
import type { HostApi } from '@solus/client-core/host-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { workspaceFor } from '@solus/client-core/workspace-registry'
import { serversStore } from '../connections/servers.store.svelte'

export type WebhookAdminApi = Pick<HostApi, 'webhookAdminList' | 'webhookAdminPause' | 'webhookAdminResume'>

export async function reachWebhookAdmin(organizationId: string): Promise<WebhookAdminApi> {
  const serviceId = solusApiId(organizationId)
  if (!workspaceFor(serversStore.workspaces, serviceId)) await serversStore.refreshDirectory()
  return serverConnections.apiFor(serviceId)
}
