import { describe, expect, test } from 'bun:test'
import {
  credentialRefSchema,
  deliverySchemaOf,
  isUploadable,
  refKeyOf,
  vaultConnectRequestSchema,
  vaultSaveKeyRequestSchema,
  vaultUploadRequestSchema,
  type CredentialRef,
} from '@solus/contracts/vault'

// docs/plans/cloud-vault.md §1, §2.3: the host and the cloud name a credential with
// one ref, and the cloud keys its table by `refKeyOf`. A key that differs between the
// two sides, or a delivery that the host's readers cannot parse, loses the credential.

describe('refKeyOf', () => {
  test('names each ref kind with one canonical string', () => {
    expect(refKeyOf({ kind: 'provider', provider: 'github' })).toBe('provider:github')
    expect(refKeyOf({ kind: 'typesafe' })).toBe('typesafe')
  })

  test('keys an MCP server by its name, so two servers at one address keep two accounts', () => {
    // WHY: a person adds the same server again to sign in with a second account.
    const url = 'https://mcp.example.test/mcp'
    expect(refKeyOf({ kind: 'mcp', slug: 'linear', serverUrl: url })).toBe('mcp:linear')
    expect(refKeyOf({ kind: 'mcp', slug: 'linear-2', serverUrl: url })).toBe('mcp:linear-2')
    // A new address of the same server keeps its key.
    expect(refKeyOf({ kind: 'mcp', slug: 'linear', serverUrl: 'https://mcp.example.test/v2' })).toBe('mcp:linear')
  })
})

describe('credential refs', () => {
  test('accepts the three kinds and refuses anything else', () => {
    const refs: CredentialRef[] = [
      { kind: 'provider', provider: 'atlassian' },
      { kind: 'mcp', slug: 'linear', serverUrl: 'https://mcp.example.test/mcp' },
      { kind: 'typesafe' },
    ]
    for (const ref of refs) expect(credentialRefSchema.parse(ref)).toEqual(ref)
    // TypeSafe is its own kind in the cloud, not a provider.
    expect(credentialRefSchema.safeParse({ kind: 'provider', provider: 'typesafe' }).success).toBe(false)
    // WHY: a provider subscription login stays on the machine where the person signed in
    // (docs/plans/provider-terms-compliance.md §3.5); the vault has no ref for one.
    expect(credentialRefSchema.safeParse({ kind: 'seat', provider: 'codex' }).success).toBe(false)
    expect(credentialRefSchema.safeParse({ kind: 'mcp', slug: 'a', serverUrl: 'not a url' }).success).toBe(false)
    // An MCP ref names its server: an address alone is not enough.
    expect(credentialRefSchema.safeParse({ kind: 'mcp', serverUrl: 'https://a.test/mcp' }).success).toBe(false)
    // The host's integration id is not part of the account's ref.
    expect(credentialRefSchema.safeParse({ kind: 'mcp', slug: 'a', serverUrl: 'https://a.test/mcp', integrationId: 'i' }).success).toBe(false)
  })
})

describe('uploads', () => {
  test('a host may upload a pasted key, but never a provider token', () => {
    // WHY: a GitHub, Google, or Atlassian token belongs to the client that issued
    // it. A Linear key was pasted, so the host that kept it moves it at sign-in.
    expect(isUploadable({ kind: 'provider', provider: 'linear' })).toBe(true)
    expect(isUploadable({ kind: 'typesafe' })).toBe(true)
    expect(isUploadable({ kind: 'provider', provider: 'github' })).toBe(false)
    expect(isUploadable({ kind: 'provider', provider: 'atlassian' })).toBe(false)
  })
})

describe('deliveries', () => {
  test("a provider delivery has today's /v1/integrations shapes, so the host's provider readers keep parsing", () => {
    const github = { accessToken: 'gho', scope: 'repo,read:org', login: 'ada' }
    expect(deliverySchemaOf({ kind: 'provider', provider: 'github' }).parse(github)).toEqual(github)
    const google = { accessToken: 'ya29', refreshToken: '', expiresAt: 1, scopes: ['drive.file'] }
    expect(deliverySchemaOf({ kind: 'provider', provider: 'google' }).parse(google)).toEqual(google)
    const atlassian = { ...google, siteUrl: 'https://a.atlassian.net', cloudId: 'site-a', siteName: 'A', products: ['jira'] }
    expect(deliverySchemaOf({ kind: 'provider', provider: 'atlassian' }).parse(atlassian)).toEqual(atlassian)
    // A delivery never carries a refresh token.
    expect(deliverySchemaOf({ kind: 'provider', provider: 'google' }).safeParse({ ...google, refreshToken: 'r' }).success).toBe(false)
  })

  test('an MCP and a TypeSafe delivery each have their own shape', () => {
    expect(deliverySchemaOf({ kind: 'mcp', slug: 'a', serverUrl: 'https://a.test/mcp' }).parse({ authorization: 'Bearer t', expiresAt: null, label: null })).toBeTruthy()
    expect(deliverySchemaOf({ kind: 'typesafe' }).parse({ key: 'ts_key' })).toEqual({ key: 'ts_key' })
  })
})

describe('requests', () => {
  const mcp = { kind: 'mcp', slug: 'linear', serverUrl: 'https://mcp.example.test/mcp' } as const

  test('an upload carries material that fits its ref', () => {
    expect(vaultUploadRequestSchema.safeParse({ ref: { kind: 'typesafe' }, material: { kind: 'key', key: 'k' }, expectedVersion: null }).success).toBe(true)
    expect(vaultUploadRequestSchema.safeParse({ ref: mcp, material: { kind: 'key', key: 'k', scheme: 'bearer' }, expectedVersion: 2, label: 'Ada' }).success).toBe(true)
    // WHY: no host uploads a CLI login file: it stays on the machine.
    expect(vaultUploadRequestSchema.safeParse({ ref: { kind: 'seat', provider: 'claude-code' }, material: { kind: 'cli-login', file: '{}' }, expectedVersion: 1 }).success).toBe(false)
    expect(vaultUploadRequestSchema.safeParse({ ref: { kind: 'typesafe' }, material: { kind: 'cli-login', file: '{}' }, expectedVersion: null }).success).toBe(false)
    // A provider ref parses, so the route can answer `not_uploadable` rather than `invalid_request`.
    expect(vaultUploadRequestSchema.safeParse({ ref: { kind: 'provider', provider: 'github' }, material: { kind: 'key', key: 'k' }, expectedVersion: null }).success).toBe(true)
    // An upload never carries a provider's refresh-token material.
    expect(vaultUploadRequestSchema.safeParse({ ref: mcp, material: { kind: 'oauth', accessToken: 'a', refreshToken: 'r', expiresAt: 1, scopes: [] }, expectedVersion: null }).success).toBe(false)
  })

  test('a pasted key is for TypeSafe or an MCP server only', () => {
    expect(vaultSaveKeyRequestSchema.safeParse({ ref: { kind: 'typesafe' }, key: 'k' }).success).toBe(true)
    expect(vaultSaveKeyRequestSchema.safeParse({ ref: mcp, key: 'k', scheme: 'basic' }).success).toBe(true)
    expect(vaultSaveKeyRequestSchema.safeParse({ ref: { kind: 'provider', provider: 'github' }, key: 'k' }).success).toBe(false)
    expect(vaultSaveKeyRequestSchema.safeParse({ ref: { kind: 'typesafe' }, key: '' }).success).toBe(false)
  })

  test('a connect names a ref, and an MCP server the profile does not name brings its auth', () => {
    expect(vaultConnectRequestSchema.parse({ ref: { kind: 'provider', provider: 'google' } })).toEqual({ ref: { kind: 'provider', provider: 'google' } })
    expect(vaultConnectRequestSchema.safeParse({ ref: mcp, auth: { kind: 'bearer', scheme: 'bearer' } }).success).toBe(true)
  })
})
