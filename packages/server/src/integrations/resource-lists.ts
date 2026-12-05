import { z } from 'zod'
import type { Client, ReadResourceResult } from '@modelcontextprotocol/client'
import type { IntegrationResource, IntegrationResourceLists, IntegrationResourceTemplate } from '@solus/contracts/integration-types'


export const MAX_LISTED_RESOURCES = 200

export interface UpstreamResourceLists {
  resources: Array<Omit<IntegrationResource, 'integrationId'>>
  templates: Array<Omit<IntegrationResourceTemplate, 'integrationId'>>
  expiresAt: number | null
}

const TTL = z.number().optional().catch(undefined)

export const NO_RESOURCES: UpstreamResourceLists = { resources: [], templates: [], expiresAt: null }

export async function listUpstreamResources(client: Client, now: number): Promise<UpstreamResourceLists> {
  if (!client.getServerCapabilities()?.resources) return NO_RESOURCES
  const lists: UpstreamResourceLists = { resources: [], templates: [], expiresAt: null }
  const expire = (ttlMs: number | undefined) => {
    if (ttlMs === undefined) return
    const expiry = now + Math.max(0, ttlMs)
    lists.expiresAt = lists.expiresAt === null ? expiry : Math.min(lists.expiresAt, expiry)
  }
  let cursor: string | undefined
  do {
    const page = await client.listResources({ cursor })
    expire(TTL.parse(page.ttlMs))
    for (const resource of page.resources) {
      if (lists.resources.length >= MAX_LISTED_RESOURCES) break
      lists.resources.push(withoutEmpty({ uri: resource.uri, name: resource.name, title: resource.title, description: resource.description, mimeType: resource.mimeType, size: resource.size }))
    }
    cursor = lists.resources.length < MAX_LISTED_RESOURCES ? page.nextCursor : undefined
  } while (cursor)
  do {
    const page = await client.listResourceTemplates({ cursor })
    expire(TTL.parse(page.ttlMs))
    for (const template of page.resourceTemplates) {
      if (lists.templates.length >= MAX_LISTED_RESOURCES) break
      lists.templates.push(withoutEmpty({ uriTemplate: template.uriTemplate, name: template.name, title: template.title, description: template.description, mimeType: template.mimeType }))
    }
    cursor = lists.templates.length < MAX_LISTED_RESOURCES ? page.nextCursor : undefined
  } while (cursor)
  return lists
}

function withoutEmpty<T extends object>(entry: T): T {
  return Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined)) as T
}

export function resourceListsOf(integrationId: string, lists: UpstreamResourceLists): IntegrationResourceLists {
  return {
    resources: lists.resources.map((resource) => ({ integrationId, ...resource })),
    templates: lists.templates.map((template) => ({ integrationId, ...template })),
  }
}

export function expandUriTemplate(template: string, values: ReadonlyMap<string, string>): string {
  return template.replace(/\{([^}]*)\}/g, (_expression, body: string) => {
    const reserved = body.startsWith('+')
    const name = reserved ? body.slice(1) : body
    if (!/^[A-Za-z0-9_.%]+$/.test(name)) {
      throw new Error(`Solus expands only {name} and {+name} in a resource template, not {${body}}.`)
    }
    const value = values.get(name)
    if (value === undefined) throw new Error(`Give a value for ${name}.`)
    return reserved ? encodeURI(value).replace(/%25([0-9A-Fa-f]{2})/g, '%$1') : encodeURIComponent(value).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
  })
}

export function readAsContent(result: ReadResourceResult) {
  return { content: result.contents.map((resource) => ({ type: 'resource' as const, resource })) }
}
