import { z } from 'zod'
import { currentPersonKey } from '../connection-credentials/acting-scope'
import { connectionCredentials } from '../connection-credentials/connection-credentials'
import type { ProviderRef } from '@solus/contracts/vault'
import { atlassianApiTokenCredentialSchema, type AtlassianApiTokenCredential } from '@solus/contracts/atlassian-api-token'

/**
 * One account, one site, one grant approved in a browser.
 *
 * `cloudId` is the site identity rather than the hostname: an OAuth token is
 * spent against `api.atlassian.com/ex/<product>/<cloudId>`, and every external
 * key persisted later is built from it, so a renamed site keeps working.
 *
 * Where it lives — the host's secret store, the scoped person's vault row, or a
 * runner's lease — is the vault's choice (docs/plans/access-model.md §2.6).
 */
export interface AtlassianOAuthCredential {
  /** Absent on grants saved before API tokens existed. */
  kind?: 'oauth'
  siteUrl: string
  cloudId: string
  siteName?: string
  products: Array<'jira'>
  accessToken: string
  /** Atlassian rotates this on every use; the new one must replace the old or
   *  the grant is lost. */
  refreshToken: string
  expiresAt: number
  scopes: string[]
}

/** A pasted API token is the fallback for a build with no OAuth client, or a
 *  site whose admin blocks OAuth apps (`@solus/contracts/atlassian-api-token`). */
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

/**
 * Whether the connection carries one OAuth scope. An API token has no scope
 * list Solus can read: it reaches what the user reaches, and a limit shows up
 * as Atlassian's own refusal on the call.
 */
export function grantsScope(credential: AtlassianStoredCredential, scope: string): boolean {
  return credential.kind === 'apiToken' || credential.scopes.includes(scope)
}

const ATLASSIAN: ProviderRef = { kind: 'provider', provider: 'atlassian' }

export function loadCredential(): Promise<AtlassianStoredCredential | null> {
  return connectionCredentials().read(currentPersonKey(), ATLASSIAN, atlassianStoredCredentialSchema)
}

export async function persistCredential(credential: AtlassianStoredCredential): Promise<void> {
  connectionCredentials().save(currentPersonKey(), ATLASSIAN, credential)
}

export async function clearCredential(): Promise<void> {
  connectionCredentials().remove(currentPersonKey(), ATLASSIAN)
}

// Consumers load through `currentCredential()` in oauth.ts, which refreshes
// first. api.ts owns the authorization header and product REST base.
