import type { Integration, IntegrationResource, IntegrationResourceTemplate } from '@solus/contracts/integration-types'
import { templateArgumentFields } from '@solus/client-core/integration-prompts'
import type { Attachment } from '@solus/contracts/types'
import type { UploadedAttachment } from './attachments'


export type ResourceChoice = IntegrationResource | IntegrationResourceTemplate

export interface ResourceSection {
  integrationId: string
  title: string
  data: ResourceChoice[]
}

export function resourceAddress(choice: ResourceChoice): string {
  return 'uri' in choice ? choice.uri : choice.uriTemplate
}

export function resourceSections(integrations: readonly Pick<Integration, 'id' | 'name'>[], resources: readonly IntegrationResource[], query: string, templates: readonly IntegrationResourceTemplate[] = []): ResourceSection[] {
  const needle = query.trim().toLowerCase()
  const matches = (choice: ResourceChoice) => !needle
    || [choice.name, choice.title ?? '', resourceAddress(choice)].some((text) => text.toLowerCase().includes(needle))
  const choices: ResourceChoice[] = [...resources, ...templates.filter((template) => templateArgumentFields(template.uriTemplate) !== null)]
  return [...integrations]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map((integration) => ({
      integrationId: integration.id,
      title: integration.name,
      data: choices.filter((choice) => choice.integrationId === integration.id && matches(choice)),
    }))
    .filter((section) => section.data.length > 0)
}

export function resourceAttachments(read: readonly Attachment[]): UploadedAttachment[] {
  return read.flatMap((attachment) => attachment.hostPath
    ? [{
        id: attachment.id,
        kind: attachment.type === 'image' ? 'image' as const : 'file' as const,
        name: attachment.name,
        hostPath: attachment.hostPath,
        mimeType: attachment.mimeType ?? 'application/octet-stream',
        size: attachment.size ?? 0,
        dataUrl: null,
      }]
    : [])
}
