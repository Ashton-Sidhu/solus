import { SvelteMap } from 'svelte/reactivity'
import type { HostApi } from '@solus/client-core/host-api'
import { resourceAttachRequest, type AttachedIntegrationResource, type Integration } from '@solus/contracts/integration-types'
import type { Attachment, IpcContext } from '@solus/contracts/types'
import { uuid } from '@solus/contracts/uuid'
import { attachmentUploads } from '../../components/input/lib/attachment-uploads.svelte'
import { serverIconUrl } from '../../components/settings/lib/integration-labels'
import type { IntegrationsStore } from './integrations.store.svelte'

interface ResourceChipServer {
  integrationId: string
  serverId: string
}

class ResourceAttachments {
  private readonly chips = new SvelteMap<string, ResourceChipServer>()
  private installed = $state<IntegrationsStore | null>(null)
  private installing: Promise<void> | null = null

  integrationsOf(serverId: string): Integration[] {
    return this.installed?.states.get(serverId)?.integrations ?? []
  }

  loadInstalled(): void {
    this.installing ??= import('./index').then((module) => { this.installed = module.mcpStore.integrations })
  }

  chipIcon(attachmentId: string): { serverName: string; src: string } | undefined {
    const chip = this.chips.get(attachmentId)
    if (!chip) return undefined
    const integration = this.integrationsOf(chip.serverId).find((candidate) => candidate.id === chip.integrationId)
    return integration && { serverName: integration.name, src: serverIconUrl(integration.url) }
  }

  attach(request: { api: Pick<HostApi, 'integrationResourceAttach'>; ctx: IpcContext; serverId: string; resource: AttachedIntegrationResource; attachments: Attachment[] }): void {
    const { resource, attachments } = request
    const name = resource.title ?? resource.name
    const chip: Attachment = { id: uuid(), type: 'file', name, path: name, hostServerId: request.serverId, mimeType: resource.mimeType }
    attachments.push(chip)
    const server = { integrationId: resource.integrationId, serverId: request.serverId }
    this.chips.set(chip.id, server)
    const read = resourceAttachRequest(resource)
    attachmentUploads.read(
      chip,
      async () => (await request.api.integrationResourceAttach(request.ctx, read))
        .map((attachment) => ({ ...attachment, hostServerId: request.serverId })),
      (read) => {
        const index = attachments.findIndex((attachment) => attachment.id === chip.id)
        if (index < 0) return
        const placed = read.map((attachment, position) => (position === 0 ? { ...attachment, id: chip.id } : attachment))
        for (const attachment of placed) this.chips.set(attachment.id, server)
        attachments.splice(index, 1, ...placed)
      },
    )
  }
}

export const resourceAttachments = new ResourceAttachments()
