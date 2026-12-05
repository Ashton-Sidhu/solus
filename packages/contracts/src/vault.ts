import { z } from 'zod'
import { integrationAuthSchema } from './integration-types'
import { oauthClientSchema, oauthTokenSchema } from './integrations/oauth-protocol'
import { atlassianApiTokenCredentialSchema } from './atlassian-api-token'



export const VAULT_PATH = '/v1/vault'
export const VAULT_CONNECT_PATH = '/v1/vault/connect'
export const VAULT_SIGN_IN_START_PATH = '/oauth/vault/start'
export const VAULT_SIGN_IN_CALLBACK_PATH = '/oauth/vault/callback'
export const VAULT_SIGN_IN_MESSAGE_TYPE = 'solus:vault-sign-in'
export const vaultSignInMessageSchema = z.object({
  type: z.literal(VAULT_SIGN_IN_MESSAGE_TYPE),
  result: z.enum(['connected', 'cancelled', 'expired', 'other-account', 'failed']),
})
export type VaultSignInMessage = z.infer<typeof vaultSignInMessageSchema>


export const vaultOAuthProviderSchema = z.enum(['github', 'atlassian'])
export type VaultOAuthProvider = z.infer<typeof vaultOAuthProviderSchema>
export const vaultProviderSchema = z.enum(['github', 'atlassian', 'linear'])
export type VaultProvider = z.infer<typeof vaultProviderSchema>

export const providerRefSchema = z.object({ kind: z.literal('provider'), provider: vaultProviderSchema }).strict()
export const mcpRefSchema = z.object({
  kind: z.literal('mcp'),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  serverUrl: z.string().min(1).max(2048).refine((value) => URL.canParse(value), 'not_a_url'),
}).strict()
export const linearRefSchema = z.object({ kind: z.literal('provider'), provider: z.literal('linear') }).strict()
export type LinearRef = z.infer<typeof linearRefSchema>

export const credentialRefSchema = z.discriminatedUnion('kind', [providerRefSchema, mcpRefSchema])
export type CredentialRef = z.infer<typeof credentialRefSchema>
export type ProviderRef = z.infer<typeof providerRefSchema>
export type McpRef = z.infer<typeof mcpRefSchema>

export function refKeyOf(ref: CredentialRef): string {
  switch (ref.kind) {
    case 'provider':
      return `provider:${ref.provider}`
    case 'mcp':
      return `mcp:${ref.slug}`
  }
}


export const vaultMaterialKindSchema = z.enum(['oauth', 'key'])
export type VaultMaterialKind = z.infer<typeof vaultMaterialKindSchema>

const atlassianSiteSchema = z.object({ id: z.string(), url: z.string().url(), name: z.string(), scopes: z.array(z.string()) })
export type AtlassianSite = z.infer<typeof atlassianSiteSchema>

export const providerOAuthMaterialSchema = z.object({
  kind: z.literal('oauth'),
  accessToken: z.string(),
  refreshToken: z.string().default(''),
  expiresAt: z.number(),
  scopes: z.array(z.string()),
  login: z.string().optional(),
  sites: z.array(atlassianSiteSchema).optional(),
  selectedSiteId: z.string().nullable().optional(),
})
export type ProviderOAuthMaterial = z.infer<typeof providerOAuthMaterialSchema>

export const mcpOAuthMaterialSchema = z.object({
  kind: z.literal('oauth'),
  token: oauthTokenSchema,
  client: oauthClientSchema,
  tokenEndpoint: z.string().min(1),
  discover: z.string().min(1),
}).strict()
export type McpOAuthMaterial = z.infer<typeof mcpOAuthMaterialSchema>

export const keySchemeSchema = z.enum(['bearer', 'basic', 'other', 'unspecified'])
export type KeyScheme = z.infer<typeof keySchemeSchema>

export const keyMaterialSchema = z.object({
  kind: z.literal('key'),
  key: z.string().min(1).max(4096),
  scheme: keySchemeSchema.optional(),
}).strict()
export type KeyMaterial = z.infer<typeof keyMaterialSchema>

export const atlassianKeyMaterialSchema = z.object({
  kind: z.literal('key'),
  credential: atlassianApiTokenCredentialSchema,
}).strict()
export type AtlassianKeyMaterial = z.infer<typeof atlassianKeyMaterialSchema>

export const uploadMaterialSchema = z.union([mcpOAuthMaterialSchema, keyMaterialSchema])
export type UploadMaterial = z.infer<typeof uploadMaterialSchema>

export function materialKindsOf(ref: CredentialRef): readonly VaultMaterialKind[] {
  switch (ref.kind) {
    case 'provider':
      return ref.provider === 'linear' ? ['key'] : ref.provider === 'atlassian' ? ['oauth', 'key'] : ['oauth']
    case 'mcp':
      return ['oauth', 'key']
  }
}

export const isUploadable = (ref: CredentialRef) => ref.kind !== 'provider' || ref.provider === 'linear'


export const githubDeliverySchema = z.object({ accessToken: z.string(), scope: z.string(), login: z.string().optional() })
export const atlassianDeliverySchema = z.object({
  accessToken: z.string(),
  refreshToken: z.literal(''),
  expiresAt: z.number(),
  scopes: z.array(z.string()),
  siteUrl: z.string(),
  cloudId: z.string(),
  siteName: z.string(),
  products: z.array(z.literal('jira')),
})
export const atlassianTokenDeliverySchema = atlassianApiTokenCredentialSchema
export const atlassianProviderDeliverySchema = z.union([atlassianTokenDeliverySchema, atlassianDeliverySchema])
export const mcpDeliverySchema = z.object({ authorization: z.string().min(1), expiresAt: z.number().nullable(), label: z.string().nullable() })
export const linearDeliverySchema = z.object({ key: z.string().min(1) })
export type LinearDelivery = z.infer<typeof linearDeliverySchema>

export type GithubDelivery = z.infer<typeof githubDeliverySchema>
export type AtlassianDelivery = z.infer<typeof atlassianDeliverySchema>
export type AtlassianTokenDelivery = z.infer<typeof atlassianTokenDeliverySchema>
export type McpDelivery = z.infer<typeof mcpDeliverySchema>
export type ProviderDelivery = GithubDelivery | AtlassianDelivery | AtlassianTokenDelivery | LinearDelivery

export const vaultDeliverySchema = z.union([
  atlassianTokenDeliverySchema,
  atlassianDeliverySchema,
  githubDeliverySchema,
  mcpDeliverySchema,
  linearDeliverySchema,
])
export type VaultDelivery = z.infer<typeof vaultDeliverySchema>

export function deliverySchemaOf(ref: CredentialRef): z.ZodType<VaultDelivery> {
  switch (ref.kind) {
    case 'provider':
      return { github: githubDeliverySchema, atlassian: atlassianProviderDeliverySchema, linear: linearDeliverySchema }[ref.provider]
    case 'mcp':
      return mcpDeliverySchema
  }
}




export const vaultReadRequestSchema = z.object({ ref: credentialRefSchema, refused: z.literal(true).optional() }).strict()
export type VaultReadRequest = z.infer<typeof vaultReadRequestSchema>

export const vaultUploadRequestSchema = z.object({
  ref: credentialRefSchema,
  material: uploadMaterialSchema,
  expectedVersion: z.number().int().positive().nullable(),
  label: z.string().max(256).nullable().optional(),
}).strict().refine(
  ({ ref, material }) => ref.kind === 'provider' || materialKindsOf(ref).includes(material.kind),
  'material_does_not_fit_ref',
)
export type VaultUploadRequest = z.infer<typeof vaultUploadRequestSchema>
export const vaultUploadResponseSchema = z.object({ version: z.number().int().positive() })


export const vaultCredentialStatusSchema = z.enum(['connected', 'needs-sign-in'])
export type VaultCredentialStatus = z.infer<typeof vaultCredentialStatusSchema>

export const vaultConnectionSchema = z.object({
  ref: credentialRefSchema,
  material: vaultMaterialKindSchema,
  status: vaultCredentialStatusSchema,
  label: z.string().nullable(),
  updatedAt: z.number(),
})
export type VaultConnection = z.infer<typeof vaultConnectionSchema>

export const vaultConnectionListSchema = z.object({ connections: z.array(vaultConnectionSchema) })

export const vaultConnectRequestSchema = z.object({
  ref: credentialRefSchema,
  auth: integrationAuthSchema.optional(),
}).strict()
export type VaultConnectRequest = z.infer<typeof vaultConnectRequestSchema>

export const vaultConnectResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('browser'), url: z.string().min(1) }),
  z.object({ kind: z.literal('key') }),
  z.object({ kind: z.literal('none') }),
])
export type VaultConnectResult = z.infer<typeof vaultConnectResultSchema>

export const vaultSaveKeyRequestSchema = z.object({
  ref: z.discriminatedUnion('kind', [mcpRefSchema, linearRefSchema]),
  key: z.string().min(1).max(4096),
  scheme: keySchemeSchema.optional(),
}).strict()
export type VaultSaveKeyRequest = z.infer<typeof vaultSaveKeyRequestSchema>

export const vaultDisconnectRequestSchema = z.object({ ref: credentialRefSchema }).strict()
export type VaultDisconnectRequest = z.infer<typeof vaultDisconnectRequestSchema>


export const vaultErrorCodeSchema = z.enum([
  'invalid_request',
  'unauthorized',
  'not_connected',
  'reconnect_required',
  'credential_held',
  'credential_refused',
  'not_uploadable',
  'not_available',
  'server_not_in_profile',
  'sign_in_unavailable',
])
export type VaultErrorCode = z.infer<typeof vaultErrorCodeSchema>

export const vaultErrorBodySchema = z.object({ error: vaultErrorCodeSchema, message: z.string().optional() })
export type VaultErrorBody = z.infer<typeof vaultErrorBodySchema>
export const vaultCredentialHeldBodySchema = z.object({ error: z.literal('credential_held'), currentVersion: z.number().int().nullable() })
export type VaultCredentialHeldBody = z.infer<typeof vaultCredentialHeldBodySchema>
