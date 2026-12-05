import { isSolusApiId, solusApiId } from '@solus/contracts/uplink'
import type { ShareResource } from '@solus/contracts/sharing'
import { serverConnections } from '@solus/client-core/server-connections'
import { rpcErrorCode } from '@solus/client-core/rpc-error'
import { workspaceFor } from '@solus/client-core/workspace-registry'
import type { WorksStore } from '../works/works.store.svelte'
import { serversStore } from '../connections/servers.store.svelte'
import { LOCAL_ORGANIZATION_ID } from '../../lib/organization-filter'

export type PublishOutcome =
  | { kind: 'committed'; cloudServerId: string }
  | { kind: 'failed'; error: string }
  | { kind: 'offline' }
  | { kind: 'denied'; error: string }

export type PublishStatus = { kind: 'pending' } | Exclude<PublishOutcome, { kind: 'committed' }>

export interface PublishRequest {
  serverId: string
  resource: ShareResource
  organizationId: string
}

export class CloudPublication {
  works: WorksStore | null = null
  private readonly uploads = new Map<string, { organizationId: string; result: Promise<PublishOutcome> }>()

  constructor(private readonly onMoved: (serverId: string, resource: ShareResource) => void = () => {}) {}

  cloudHomeOf(serverId: string, resource: ShareResource): string | null {
    if (isSolusApiId(serverId)) return serverId
    if (resource.kind !== 'work') return null
    const organizationId = this.works?.works[resource.id]?.organizationId
    return organizationId && organizationId !== LOCAL_ORGANIZATION_ID ? solusApiId(organizationId) : null
  }

  async reachCloud(cloudServerId: string): Promise<void> {
    if (!workspaceFor(serversStore.workspaces, cloudServerId)) await serversStore.refreshDirectory()
  }

  upload(request: PublishRequest): Promise<PublishOutcome> {
    const key = `${request.serverId}|${request.resource.kind}|${request.resource.id}`
    const running = this.uploads.get(key)
    if (running) {
      return running.organizationId === request.organizationId
        ? running.result
        : Promise.resolve({ kind: 'failed', error: 'This resource is already being published to another organization.' })
    }
    const result = this.runUpload(request).finally(() => { this.uploads.delete(key) })
    this.uploads.set(key, { organizationId: request.organizationId, result })
    return result
  }

  private async runUpload(request: PublishRequest): Promise<PublishOutcome> {
    const { serverId, resource, organizationId } = request
    if (resource.kind === 'session') return { kind: 'failed', error: 'A session stays on its host.' }
    if (serverConnections.readinessFor(serverId).readiness !== 'ready') return { kind: 'offline' }
    try {
      return await this.uploadWork(serverId, resource.id, organizationId)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (error instanceof Error && rpcErrorCode(error) === 'FORBIDDEN') return { kind: 'denied', error: message }
      return { kind: 'failed', error: message }
    }
  }

  private async uploadWork(serverId: string, workId: string, organizationId: string): Promise<PublishOutcome> {
    const host = serverConnections.apiFor(serverId)
    const transfer = await host.workExportForCloud(workId)
    const cloudServerId = solusApiId(organizationId)
    await this.reachCloud(cloudServerId)
    await serverConnections.apiFor(cloudServerId).workUpload(transfer)
    await host.workMarkMoved(workId, transfer.fingerprint, organizationId)
    this.works?.markPublished(workId, organizationId, cloudServerId)
    this.onMoved(serverId, { kind: 'work', id: workId })
    return { kind: 'committed', cloudServerId }
  }
}
