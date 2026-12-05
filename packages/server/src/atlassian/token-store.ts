import { z } from 'zod'
import { currentPersonKey } from '../vault/acting-scope'
import { vault } from '../vault/vault'
import type { ProviderRef } from '@solus/contracts/vault'
import { atlassianApiTokenCredentialSchema, type AtlassianApiTokenCredential } from '@solus/contracts/atlassian-api-token'

export interface AtlassianOAuthCredential {
  kind?: 'oauth'
  siteUrl: string
  cloudId: string
  siteName?: string
  products: Array<'jira'>
  accessToken: string
  refreshToken: string
  expiresAt: number
  scopes: string[]
}

export type AtlassianStoredCredential = AtlassianOAuthCredential | AtlassianApiTokenCredential

const atlassianStoredCredentialSchema = z.union([
  atlassianApiTokenCredentialSchema,
  z.object({
    kind: z.literal('oauth').optional(),
    siteUrl: z.string(),
    cloudId: z.string(),
    siteName: z.string().optional(),
    products: z.array(z.literal('jira')),
    accessToken: z.string(),
    refreshToken: z.string(),
    expiresAt: z.number(),
    scopes: z.array(z.string()),
  }),
])

export function grantsScope(credential: AtlassianStoredCredential, scope: string): boolean {
  return credential.kind === 'apiToken' || credential.scopes.includes(scope)
}

const ATLASSIAN: ProviderRef = { kind: 'provider', provider: 'atlassian' }

export function loadCredential(): Promise<AtlassianStoredCredential | null> {
  return vault().read(currentPersonKey(), ATLASSIAN, atlassianStoredCredentialSchema)
}

export async function persistCredential(credential: AtlassianStoredCredential): Promise<void> {
  vault().save(currentPersonKey(), ATLASSIAN, credential)
}

export async function clearCredential(): Promise<void> {
  vault().remove(currentPersonKey(), ATLASSIAN)
}
