/**
 * Integrations (docs/plans/mcp-integrations.md): a remote MCP server a host knows,
 * the catalog a person adds one from, and the probe that decides how it
 * authenticates. Phase 1 has anonymous MCP servers only: no connection, no policy,
 * no OpenAPI document. Zod is the contract so the clients and the host decode one
 * shape.
 */

import { z } from 'zod'
import { resourceRoleSchema } from './sharing'
import { firstPartyClientIdSchema } from './first-party-clients'
import type { FoundPortPlace, FoundPortScan, IntegrationReachable } from './integrations/local-servers'

const noAuthSchema = z.object({
  kind: z.literal('none'),
  oauth: z.object({ discover: z.string().min(1) }).optional(),
})

/** One OAuth scope (RFC 6749 §3.3): printable ASCII with no space, quote, or backslash. */
export const oauthScopeSchema = z.string().min(1).max(256).regex(/^[\x21\x23-\x5B\x5D-\x7E]+$/, 'A scope has no spaces, quotes, or backslashes')

/** The scopes a person asks for at sign-in, in place of the ones the server's metadata names. */
export const oauthScopesSchema = z.array(oauthScopeSchema).min(1).max(64)

const oauthAuthSchema = z.object({
  kind: z.literal('oauth'),
  /** The metadata address the server's challenge names. */
  discover: z.string().min(1),
  /** The scopes the person chose when they added the server; absent, the sign-in asks for the ones the server names. */
  scopes: oauthScopesSchema.optional(),
  registration: z.enum(['dynamic', 'metadata-document', 'client-required']),
  /** A saved public client ID for a `client-required` server. The secret stays on the host. */
  clientId: z.string().min(1).optional(),
  /** True when the owner also saved a client secret. The secret itself never leaves the host. */
  hasClientSecret: z.boolean().optional(),
  /**
   * The public client ID the server gave Solus when Solus registered itself
   * (docs/plans/mcp-oauth-callback.md). Some servers give every client the same
   * static ID (HiddenLayer's); the owner's client form starts from it.
   */
  registeredClientId: z.string().min(1).max(512).optional(),
  /**
   * `client-required` only because Solus's Client ID Metadata Document was not
   * confirmed when the server refused (mcp-integrations.md §13.1): the server
   * reads such documents but has no registration endpoint. The host takes the
   * mark back once it confirms the document, with no step of the person.
   */
  awaitsClientDocument: z.literal(true).optional(),
  /**
   * The server's authorization server is one Solus registered an app with
   * (§13.1): sign-in goes through that app and the person enters no client.
   * The owner's own client, when saved, still wins.
   */
  firstParty: firstPartyClientIdSchema.optional(),
})

const bearerAuthSchema = z.object({
  kind: z.literal('bearer'),
  scheme: z.enum(['bearer', 'basic', 'other', 'unspecified']),
})

/** The name of one environment variable of a `stdio` integration (docs/plans/mcp-first-class.md §7.1). */
export const integrationEnvNameSchema = z.string().max(128).regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Use letters, digits, and underscores, and do not start with a digit')

/** The names of a `stdio` integration's environment variables: no name twice. */
export const integrationEnvNamesSchema = z.array(integrationEnvNameSchema).max(64)
  .refine((names) => new Set(names).size === names.length, 'Give each environment variable name once')

/** Headers the MCP transport or HTTP itself sets: a person's header may not replace one. */
const RESERVED_HEADER_NAMES = new Set(['host', 'content-length', 'content-type', 'accept', 'connection', 'transfer-encoding', 'te', 'upgrade', 'keep-alive', 'proxy-authorization', 'cookie', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id'])

/** The name of one header of a `headers` integration: an HTTP token (RFC 9110 §5.6.2) that is not reserved. */
export const integrationHeaderNameSchema = z.string().min(1).max(128)
  .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, 'Use letters, digits, and hyphens in a header name')
  .refine((name) => !RESERVED_HEADER_NAMES.has(name.toLowerCase()), 'Solus sets this header itself')

/** The header names of a `headers` integration: no name twice, in any case. */
export const integrationHeaderNamesSchema = z.array(integrationHeaderNameSchema).min(1).max(32)
  .refine((names) => new Set(names.map((name) => name.toLowerCase())).size === names.length, 'Give each header name once')

/**
 * A server at a URL that takes headers from each person (docs/plans/mcp-add-server.md):
 * the names only. The values are each person's, saved on the host as a
 * command's environment values are, so the record stays on the host it was
 * added on and is not an agent profile entry.
 */
const headersAuthSchema = z.object({ kind: z.literal('headers'), names: integrationHeaderNamesSchema }).strict()

/**
 * How a server at a URL authenticates (§3.2). `none`: tools work for everyone;
 * `oauth` is kept when the server also advertises it. `oauth`: each person signs
 * in once. `bearer`: each person pastes a key. The agent profile carries these
 * kinds only: a `stdio` integration is not a profile entry (mcp-first-class.md §7.8).
 */
export const remoteIntegrationAuthSchema = z.discriminatedUnion('kind', [noAuthSchema, oauthAuthSchema, bearerAuthSchema])
export type RemoteIntegrationAuth = z.infer<typeof remoteIntegrationAuthSchema>

/**
 * A Solus MCP server that runs a vendor's CLI on the host
 * (docs/plans/atlassian-cli-server.md): the CLI holds the person's sign-in in
 * its own folder on that host. The connection is set up in steps of its own
 * (install, sign in, choose a site), not through the connect flow of the
 * other kinds, and it stays on the host it was made on.
 */
const cliAuthSchema = z.object({ kind: z.literal('cli') }).strict()

/**
 * How an integration authenticates: a remote kind, `headers` for a server at a
 * URL that takes the person's headers, or `env` for a `stdio` integration
 * (mcp-first-class.md §7.1), or `cli` for a server that runs a vendor's CLI.
 * `headers` and `env` hold names only. The values are each person's
 * connection, in the vault on the host.
 */
export const integrationAuthSchema = z.discriminatedUnion('kind', [
  noAuthSchema,
  oauthAuthSchema,
  bearerAuthSchema,
  headersAuthSchema,
  z.object({ kind: z.literal('env'), names: integrationEnvNamesSchema.refine((names) => names.length > 0, 'Name at least one environment variable') }),
  cliAuthSchema,
])
export type IntegrationAuth = z.infer<typeof integrationAuthSchema>

/**
 * `mcp`: a remote MCP server at an HTTPS URL. `solus`: an MCP server Solus
 * writes and runs inside the host (§13.6), for a service with no usable one;
 * its `url` is the address `solus:<server id>`. `stdio`: a command the host
 * starts and talks to on standard input and output (mcp-first-class.md §7);
 * its `url` is the address `stdio:<launch id>`.
 */
export const integrationKindSchema = z.enum(['mcp', 'solus', 'stdio'])
export type IntegrationKind = z.infer<typeof integrationKindSchema>

const SOLUS_ADDRESS_PREFIX = 'solus:'

/** The address of a Solus MCP server (§13.6), in place of a URL. */
export const solusServerAddressSchema = z.string().regex(/^solus:[a-z0-9]+(?:-[a-z0-9]+)*$/)

export function solusServerAddress(serverId: string): string {
  return `${SOLUS_ADDRESS_PREFIX}${serverId}`
}

/** The Solus server an address names, or null for an HTTPS URL. */
export function solusServerIdOf(address: string): string | null {
  return solusServerAddressSchema.safeParse(address).success ? address.slice(SOLUS_ADDRESS_PREFIX.length) : null
}

/**
 * The command, the arguments, and the working directory of a `stdio`
 * integration (mcp-first-class.md §7.1). `command` is a program on the host's
 * PATH or an absolute path. No shell reads any of it: nothing expands `~`,
 * `$VAR`, or a glob in an argument. `cwd` is a host path; `~` is allowed, and
 * the host resolves it before the process starts.
 */
export const integrationLaunchSchema = z.object({
  command: z.string().min(1).max(1024),
  args: z.array(z.string().max(4096)).max(64),
  cwd: z.string().min(1).max(4096).optional(),
}).strict()
export type IntegrationLaunch = z.infer<typeof integrationLaunchSchema>

/**
 * When the host stops a `stdio` integration's process that no call uses: after
 * that many minutes, or `never`. A record without it stops after 10 minutes.
 */
export const integrationIdleStopSchema = z.union([z.number().int().min(1).max(24 * 60), z.literal('never')])
export type IntegrationIdleStop = z.infer<typeof integrationIdleStopSchema>

/** The minutes a command runs without use when its record names no `idleStop`. */
export const DEFAULT_IDLE_STOP_MINUTES = 10

/**
 * The address of a `stdio` integration: `stdio:` and the first 16 hexadecimal
 * characters of SHA-256 over `JSON.stringify([command, ...args])`. The host
 * computes it, so two records with one command have one address.
 */
export const stdioServerAddressSchema = z.string().regex(/^stdio:[0-9a-f]{16}$/)

/**
 * A server's own icon (MCP `serverInfo.icons`) as `data:` URIs that the host
 * fetched, so no client fetches an address the server chose: one for a light
 * background, and one for a dark background when the server has one.
 */
export const integrationIconSchema = z.object({
  light: z.string().startsWith('data:image/'),
  dark: z.string().startsWith('data:image/').optional(),
})
export type IntegrationIcon = z.infer<typeof integrationIconSchema>

/**
 * A root record (§3.3). Every integration is one person's (docs/plans/access-model.md,
 * D3): its owner alone sees, uses, and changes it. `slug` is the tool prefix,
 * unique among the owner's integrations in an organization.
 */
export const integrationSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  ownerKey: z.string().min(1),
  kind: integrationKindSchema,
  slug: z.string().min(1),
  name: z.string().min(1),
  url: z.string().min(1),
  auth: integrationAuthSchema,
  /** Every credential value comes from this host. The templates and values stay on the host. */
  usesHostCredentials: z.literal(true).optional(),
  /** The command of a `stdio` integration (§7.1); absent for the other kinds. */
  launch: integrationLaunchSchema.optional(),
  /** When the host stops the command's process without use; absent for the other kinds and for the default. */
  idleStop: integrationIdleStopSchema.optional(),
  /**
   * `resolveProjectKey` of the project the integration came from
   * (mcp-first-class.md §8.4): it joins only the runs of that project. Absent:
   * it joins every run of its owner.
   */
  projectKey: z.string().min(1).optional(),
  /** The folder name of that project when the integration was added: the row says "Only in <projectName>" (§8.4). */
  projectName: z.string().min(1).optional(),
  /**
   * The project keys where the owner turned it off (docs/plans/project-mcp-servers.md):
   * it joins no run of those projects, a worktree of one included. Absent: on in every project it joins.
   */
  offInProjects: z.array(z.string().min(1)).optional(),
  /**
   * The codebase it is available in (docs/plans/project-mcp-servers.md,
   * "Codebases"): it joins only the runs of sessions in that codebase. A record
   * has `projectKey` or `codebaseId`, never both.
   */
  codebaseId: z.string().min(1).optional(),
  /** The name of that codebase when the integration moved there, for the row's "Only in <codebase>". */
  codebaseName: z.string().min(1).optional(),
  /** The codebase ids where the owner turned it off: it joins no run of a session in those codebases. */
  offInCodebases: z.array(z.string().min(1)).optional(),
  /**
   * The upstream tools the owner turned off: agents do not see them and the
   * gateway refuses a call to one. A tool the server adds later is on.
   * A host from before this field sends none.
   */
  disabledTools: z.array(z.string()).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** The reader's resource role (docs/plans/access-model.md §2.7): `owner` on every one a host answers, since an integration is personal. Absent in the store. */
  role: resourceRoleSchema.optional(),
  /** The server's own icon, when it sent one and the host could fetch it. Absent in the store: the host keeps it in `integration_icon`. */
  icon: integrationIconSchema.optional(),
})
export type Integration = z.infer<typeof integrationSchema>

/** One MCP entry of the integrations.sh feed (§3.1). `url` is the feed's `connectUrl`. Read on demand; never stored. */
export const catalogEntrySchema = z.object({
  id: z.string().min(1),
  kind: integrationKindSchema,
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  domain: z.string(),
  icon: z.string().optional(),
  categories: z.array(z.string()),
  popularity: z.number().nullable(),
  url: z.string().min(1),
  /** Set on an entry of the Solus catalog (§13.5); absent on the feed's. */
  source: z.literal('solus').optional(),
  /** The vendor's page for creating the OAuth client or the key the server needs (§13.5). */
  authHelp: z.string().optional(),
})
export type CatalogEntry = z.infer<typeof catalogEntrySchema>

/** One upstream tool as `tools/list` reported it. `readOnly` and `destructive` are the server's hints. */
export const integrationToolSummarySchema = z.object({
  name: z.string().min(1),
  title: z.string().optional(),
  description: z.string(),
  readOnly: z.boolean(),
  destructive: z.boolean(),
})
export type IntegrationToolSummary = z.infer<typeof integrationToolSummarySchema>

/**
 * The caller's process of a `stdio` integration (mcp-first-class.md §7.3).
 * `stopped`: none runs; the next use starts one. `running`: one runs.
 * `failed`: it ended three times within 10 seconds of a start in 5 minutes,
 * or its command is not installed; only Start again (`integrationProcessStart`)
 * or a change of the record starts it again. `message` says why it stopped or
 * failed. `stderrTail` is the last 4 KB its standard error wrote; it can hold
 * a secret the server printed, so only the owner gets it. No PID crosses.
 * `startFailure` says why a `failed` process never started: `spawn` found no
 * program (or no working directory), or found one it may not run.
 */
export type IntegrationStopReason = 'idle' | 'stop' | 'limit'

export interface IntegrationProcessFacts {
  state: 'stopped' | 'running' | 'failed'
  message?: string
  /**
   * Why a process that ran is `stopped` (§7.3): 10 minutes without use, the
   * person's Stop, or room for another command at the host's limit. Absent
   * when none ran since the host started, and after an end by itself, which
   * has `message`.
   */
  stopReason?: IntegrationStopReason
  stderrTail?: string
  startFailure?: 'not-installed' | 'not-runnable'
}

/**
 * A provider CLI's own copy of a server that Solus runs, which the caller's last
 * run on that provider left out (the CLI skip, mcp-first-class.md §8.5). Claude
 * Code leaves a copy out by its address and does not say which copy it had, so
 * its entry has no `serverName` or `scope`. Codex names the copy and the config
 * layer it came from: `user` (`~/.codex/config.toml`) or `project`
 * (`.codex/config.toml` in the project). No path crosses.
 */
export interface IntegrationCliSkip {
  provider: 'claude-code' | 'codex'
  serverName?: string
  scope?: 'user' | 'project'
}

/** What the gateway read from one MCP server for the caller. No credential enters this reply. */
export interface IntegrationFacts {
  era: 'modern' | 'legacy' | null
  instructions: string | null
  capabilities: { prompts: boolean; resources: boolean; resourceSubscribe: boolean; tasks: boolean }
  /** `stdio` integrations only. */
  process?: IntegrationProcessFacts
  /** The CLI copies the caller's runs left out (§8.5). Absent when none did, and from a host before C2. */
  cliSkips?: IntegrationCliSkip[]
  reachable?: IntegrationReachable
}

/** One resource an MCP server lists (`resources/list`, mcp-first-class.md §11.1). The server's text is data. */
export interface IntegrationResource {
  integrationId: string
  uri: string
  name: string
  title?: string
  description?: string
  mimeType?: string
  /** Bytes, when the server says. */
  size?: number
}

/** One URI template an MCP server lists (`resources/templates/list`). */
export interface IntegrationResourceTemplate {
  integrationId: string
  uriTemplate: string
  name: string
  title?: string
  description?: string
  mimeType?: string
}

export interface IntegrationResourceLists {
  resources: IntegrationResource[]
  templates: IntegrationResourceTemplate[]
}

/**
 * The caller's MCP resources and templates (§11.4): of one integration, or of
 * every integration that joins a run in `projectPath` (§8.4). A server that
 * does not answer in 10 seconds is left out.
 */
export const integrationResourceListRequestSchema = z.object({
  integrationId: z.string().min(1).optional(),
  projectPath: z.string().min(1).max(4096).optional(),
  /** The codebase of the conversation: its servers join in place of the project's (docs/plans/project-mcp-servers.md decision 9). */
  codebaseId: z.string().min(1).max(200).optional(),
}).strict()
export type IntegrationResourceListRequest = z.infer<typeof integrationResourceListRequestSchema>

const resourceUriSchema = z.string().min(1).max(2048)

/**
 * Read one MCP resource as the caller and keep its contents in the
 * conversation's attachment store (§11.3). A template names its variables'
 * values; the host expands `{name}` and `{+name}` only.
 */
export const integrationResourceAttachRequestSchema = z.union([
  z.object({ integrationId: z.string().min(1), uri: resourceUriSchema }).strict(),
  z.object({
    integrationId: z.string().min(1),
    uriTemplate: resourceUriSchema,
    arguments: z.array(z.object({ name: z.string().min(1).max(200), value: z.string().max(2048) }).strict()).max(20),
  }).strict(),
])
export type IntegrationResourceAttachRequest = z.infer<typeof integrationResourceAttachRequestSchema>

/** What an attach reads: a listed resource, or a template with the values the argument form gave (§11.3). */
export type AttachedIntegrationResource = IntegrationResource | (IntegrationResourceTemplate & { arguments: Array<{ name: string; value: string }> })

/** The host's request for one attach, on every client. */
export function resourceAttachRequest(resource: AttachedIntegrationResource): IntegrationResourceAttachRequest {
  return 'uri' in resource
    ? { integrationId: resource.integrationId, uri: resource.uri }
    : { integrationId: resource.integrationId, uriTemplate: resource.uriTemplate, arguments: resource.arguments }
}

/** What a tool does, from the server's own hints: a tool with no read-only hint may write. */
export type ToolAccess = 'Read' | 'Write' | 'Destructive'

export function toolAccess(tool: Pick<IntegrationToolSummary, 'readOnly' | 'destructive'>): ToolAccess {
  if (tool.destructive) return 'Destructive'
  return tool.readOnly ? 'Read' : 'Write'
}

/**
 * What the probe saw (§3.2). Signals record status, media type, challenge, and
 * metadata results; never a body or a URL.
 */
export const integrationProbeSignalSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('request'),
    method: z.enum(['server/discover', 'initialize', 'tools/list']),
    status: z.number().int(),
    media: z.enum(['json', 'event-stream', 'html', 'text', 'other', 'none']),
    answer: z.enum(['result', 'error', 'none']),
    challenge: z.object({
      scheme: z.enum(['bearer', 'basic', 'other']),
      resourceMetadata: z.boolean(),
      scope: z.boolean(),
    }).optional(),
  }),
  z.object({
    kind: z.literal('revision'),
    revision: z.enum(['2026-07-28', 'legacy']),
  }),
  z.object({
    kind: z.literal('resource-metadata'),
    result: z.enum(['ok', 'missing', 'invalid', 'mismatch', 'blocked']),
  }),
  z.object({
    kind: z.literal('authorization-server-metadata'),
    result: z.enum(['ok', 'missing', 'invalid', 'unsupported', 'blocked']),
  }),
])
export type IntegrationProbeSignal = z.infer<typeof integrationProbeSignalSchema>

const probeSignalsSchema = z.array(integrationProbeSignalSchema)

/** `undetermined` creates nothing: the person sees the reason and can retry. A probe reads a server at an address, so its auth is a remote kind. */
export const integrationProbeResultSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('anonymous'),
    auth: remoteIntegrationAuthSchema,
    tools: z.array(integrationToolSummarySchema),
    signals: probeSignalsSchema,
  }),
  z.object({ outcome: z.literal('oauth'), auth: remoteIntegrationAuthSchema, signals: probeSignalsSchema }),
  z.object({ outcome: z.literal('credentials-required'), auth: remoteIntegrationAuthSchema, signals: probeSignalsSchema }),
  z.object({
    outcome: z.literal('undetermined'),
    reason: z.enum(['unavailable', 'unreachable', 'timeout', 'redirected', 'refused', 'not_mcp', 'initialize_error', 'tools_error', 'oauth_unusable']),
    signals: probeSignalsSchema,
  }),
])
export type IntegrationProbeResult = z.infer<typeof integrationProbeResultSchema>
export type IntegrationProbeUndeterminedReason = Extract<IntegrationProbeResult, { outcome: 'undetermined' }>['reason']

/** A loopback host name: `localhost`, a `.localhost` name, `127.x.x.x`, or `[::1]`. */
export function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(hostname)
}

/**
 * A custom URL (§3.1): HTTPS, or HTTP to a server on the host's own loopback,
 * with no credentials, fragment, or placeholder.
 */
export const integrationUrlSchema = z.string().trim().max(4096).refine((value) => {
  if (/[{}]|%7b|%7d/i.test(value)) return false
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHostname(url.hostname))
  // A query is allowed: catalog entries carry server options such as PostHog's `mode=tools`.
  return secure && !url.username && !url.password && !url.hash && !value.includes('#')
}, 'Use an HTTPS address, or HTTP on localhost, with no credentials or fragment')

const integrationNameSchema = z.string().trim().min(1).max(200)

/** An address a person may add: an HTTPS URL, or a Solus MCP server's address from the catalog. */
export const integrationAddressSchema = z.union([integrationUrlSchema, solusServerAddressSchema])

export const integrationProbeRequestSchema = z.object({ url: integrationAddressSchema }).strict()
export type IntegrationProbeRequest = z.infer<typeof integrationProbeRequestSchema>

const integrationSlugInputSchema = z.string().trim().min(1).max(40)

/**
 * The owner's OAuth client for a server with no dynamic registration
 * (§4.3). The host stores the secret; the client sends it once and never reads it back.
 */
export const integrationOAuthClientInputSchema = z.object({
  clientId: z.string().trim().min(1).max(512),
  clientSecret: z.string().max(4096).optional(),
}).strict()
export type IntegrationOAuthClientInput = z.infer<typeof integrationOAuthClientInputSchema>

/** What OAuth a person sets up when they add a server: the scopes to ask for, and their own client. */
const oauthChoiceFields = {
  scopes: oauthScopesSchema.optional(),
  client: integrationOAuthClientInputSchema.optional(),
}

/**
 * How the person says a new server at a URL authenticates
 * (docs/plans/mcp-add-server.md). `automatic` keeps what the probe finds; its
 * OAuth fields apply only when the probe finds OAuth. `oauth` is refused when
 * the server offers no OAuth. `bearer`, `none`, and `headers` override the
 * probe, which then only needs to reach the server.
 */
export const integrationAuthChoiceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('automatic'), ...oauthChoiceFields }).strict(),
  z.object({ kind: z.literal('oauth'), ...oauthChoiceFields }).strict(),
  z.object({ kind: z.literal('bearer') }).strict(),
  z.object({ kind: z.literal('none') }).strict(),
  z.object({ kind: z.literal('headers'), names: integrationHeaderNamesSchema }).strict(),
])
export type IntegrationAuthChoice = z.infer<typeof integrationAuthChoiceSchema>

/**
 * One place where an MCP server can be available and on
 * (docs/plans/project-mcp-servers.md): a project, by a folder on the host, or a
 * codebase, by its id. The host resolves it (`integrationPlace`).
 */
export const integrationPlaceSchema = z.union([
  z.object({ projectPath: z.string().min(1).max(4096) }).strict(),
  z.object({ codebaseId: z.string().min(1).max(200) }).strict(),
])
export type IntegrationPlace = z.infer<typeof integrationPlaceSchema>

/** One project of a codebase on this host: a root that is a project, or a repository inside a container root. */
export interface IntegrationPlaceMember {
  path: string
  name: string
  projectKey: string
}

/**
 * A place as this host resolves it (decision 11). `project`: its key, the key
 * of `projectKey` and `offInProjects`. `codebase`: its id, and its member
 * projects on this host, whose project servers join its runs.
 */
export type IntegrationPlaceKeys =
  | { kind: 'project'; path: string; name: string; projectKey: string }
  | { kind: 'codebase'; codebaseId: string; name: string; members: IntegrationPlaceMember[] }

/** A server at an address. The server derives `slug` from `name` when it is absent; `auth` left out is `automatic`. */
export const integrationUrlCreateRequestSchema = z.object({
  name: integrationNameSchema,
  url: integrationAddressSchema,
  slug: integrationSlugInputSchema.optional(),
  auth: integrationAuthChoiceSchema.optional(),
  /** A folder of a project on the host: the server is available in that project only (docs/plans/project-mcp-servers.md). */
  projectPath: z.string().min(1).max(4096).optional(),
  /** The server is available in that codebase only. Not with `projectPath`. */
  codebaseId: z.string().min(1).max(200).optional(),
}).strict()
export type IntegrationUrlCreateRequest = z.infer<typeof integrationUrlCreateRequestSchema>

/** One line a person types, as `splitCommandLine` reads it (§7.4). */
export const integrationCommandLineSchema = z.string().trim().min(1).max(8192)

/**
 * A `stdio` integration (mcp-first-class.md §7.6): exactly one of
 * `commandLine` (the host splits it, §7.4) or `launch` (already split).
 * `envNames` are names only; each person gives the values when they connect.
 * `projectPath` makes it a project integration (§8.4): it joins only that
 * project's runs, and its working directory is the project root when `launch`
 * names none. Needs `host.admin` (§7.2).
 */
export const integrationCommandCreateRequestSchema = z.object({
  name: integrationNameSchema,
  commandLine: integrationCommandLineSchema.optional(),
  launch: integrationLaunchSchema.optional(),
  envNames: integrationEnvNamesSchema.default([]),
  slug: integrationSlugInputSchema.optional(),
  projectPath: z.string().min(1).max(4096).optional(),
  /** The command is available in that codebase only. Not with `projectPath`. */
  codebaseId: z.string().min(1).max(200).optional(),
}).strict().refine((request) => (request.commandLine === undefined) !== (request.launch === undefined), 'Give a command line or a launch, not both')
export type IntegrationCommandCreateRequest = z.infer<typeof integrationCommandCreateRequestSchema>

export const integrationCreateRequestSchema = z.union([integrationUrlCreateRequestSchema, integrationCommandCreateRequestSchema])
export type IntegrationCreateRequest = z.infer<typeof integrationCreateRequestSchema>

/** `oauthClient`: an object saves the owner's client; `null` removes it. */
export const integrationUpdateRequestSchema = z.object({
  id: z.string().min(1),
  name: integrationNameSchema.optional(),
  url: integrationUrlSchema.optional(),
  oauthClient: z.union([integrationOAuthClientInputSchema, z.null()]).optional(),
  /** An `oauth` server's scopes; `null` goes back to the ones the server names. The next sign-in asks for them. */
  scopes: z.union([oauthScopesSchema, z.null()]).optional(),
  /** A `headers` server's new header names. Every person gives values for new names again. */
  headerNames: integrationHeaderNamesSchema.optional(),
  /** Replaces the whole list of tools turned off. */
  disabledTools: z.array(z.string().min(1).max(200)).max(1000).optional(),
  /** A `stdio` integration's new command (§7.6). Needs `host.admin`; it drops the saved facts and stops the process. */
  launch: integrationLaunchSchema.optional(),
  /** A `stdio` integration's new environment variable names; an empty list needs none. Needs `host.admin`. */
  envNames: integrationEnvNamesSchema.optional(),
  /** When the host stops a `stdio` integration's process without use. Needs `host.admin`; the process keeps running. */
  idleStop: integrationIdleStopSchema.optional(),
  /**
   * The switch of one place (docs/plans/project-mcp-servers.md): on or off in
   * that project or codebase. The other places keep their state.
   */
  inPlace: z.object({ place: integrationPlaceSchema, enabled: z.boolean() }).strict().optional(),
  /** The move (decisions 7 and 13): available in all projects, or in one project or codebase only. */
  availableIn: z.union([z.literal('all_projects'), integrationPlaceSchema]).optional(),
}).strict().refine(
  ({ id: _id, inPlace, availableIn, idleStop, ...change }) => {
    const aloneCount = [inPlace, availableIn, idleStop].filter((value) => value !== undefined).length
    return aloneCount === 0 || (aloneCount === 1 && Object.values(change).every((value) => value === undefined))
  },
  'A project switch, a move, or a stop time goes alone, without another change.',
)
export type IntegrationUpdateRequest = z.infer<typeof integrationUpdateRequestSchema>

export const integrationIdRequestSchema = z.object({ id: z.string().min(1) }).strict()
export type IntegrationIdRequest = z.infer<typeof integrationIdRequestSchema>

/**
 * Start the caller's process of a `stdio` integration and list its tools
 * (mcp-first-class.md §7.7: Start and test, Start again). It clears `failed`.
 * `recheck` is Test again: the saved verdict is dropped and the revision is
 * checked again, which starts the command twice. Needs `host.admin`.
 */
export const integrationProcessStartRequestSchema = z.object({
  id: z.string().min(1),
  recheck: z.boolean().optional(),
}).strict()
export type IntegrationProcessStartRequest = z.infer<typeof integrationProcessStartRequestSchema>

/**
 * A config file in which another tool keeps MCP servers (mcp-first-class.md
 * §8.1): a project `.mcp.json`, Claude Code's `~/.claude.json`, Codex
 * `config.toml`, Google Antigravity's `~/.gemini/config/mcp_config.json`, Cursor's and VS Code's
 * `mcp.json`, and Claude Desktop's config.
 */
export const CONFIG_FILE_KINDS = ['mcp-json', 'claude-json', 'codex-config', 'antigravity-config', 'cursor', 'vscode', 'claude-desktop'] as const
export type ConfigFileKind = (typeof CONFIG_FILE_KINDS)[number]

/**
 * Where the host read a found server (§8.2): one entry of one config file.
 * `path` is the file as the person reads it, with `~` for the home folder of
 * the host. `name` is the server's name in that file.
 */
export interface FoundPlace {
  kind: 'file'
  file: ConfigFileKind
  scope: 'user' | 'project'
  path: string
  name: string
  /** The file as the host reads it, for the host's editor (§8.8). Never its content: a config file can hold a secret. */
  filePath: string
  /** The file turns the server off (Codex `enabled = false`, or Claude Code's list for the project), so its tool does not load it. */
  turnedOff?: boolean
  /** The caller may turn the server off or on in this file (§8.8): Codex, and Claude Code in a project. */
  canTurnOff?: boolean
  /** The caller may delete the entry from this file (§8.8). */
  canDelete?: boolean
}

/** A found server's transport, as the host read it. Names only: no value of `env` or of a header leaves the host. */
export type FoundTransport =
  | { kind: 'stdio'; command: string; args: string[]; envNames: string[]; cwd?: string }
  | { kind: 'http'; url: string; headerNames: string[] }
  | { kind: 'sse'; url: string }

/**
 * `sse`: the deprecated HTTP+SSE transport. `expansion`: `${…}` in the command,
 * the arguments, the folder, or the URL, which Solus does not expand.
 * `not-allowed`: a command, for a person without `host.admin`. `invalid`: the
 * entry does not read as an MCP server Solus can run.
 */
export type FoundUnsupportedReason = 'sse' | 'expansion' | 'not-allowed' | 'invalid'

/**
 * An MCP server the host read from a config file (§8.2). It is not an
 * integration until the person adds it. One found server for one address: the
 * same command in two files is one found server with two places. `added`: the
 * caller has an integration with that address. `changed`: the caller has an
 * integration of the same name, kind, and scope whose address differs, so the
 * file now holds another command or URL; `integrationId` names it.
 */
export interface FoundServer {
  foundId: string
  /** A hash of the transport and the scope as the host read them. An add with another fingerprint is refused (§8.3). */
  fingerprint: string
  name: string
  foundIn: Array<FoundPlace | FoundPortPlace>
  /** Null only for an `invalid` entry, which names no command or URL Solus can read. */
  transport: FoundTransport | null
  state: 'new' | 'added' | 'changed' | 'unsupported'
  integrationId?: string
  unsupported?: FoundUnsupportedReason
  /** Only project files hold it: an add joins only the runs of that project (§8.4). */
  projectOnly: boolean
  /** The environment names, or `Authorization`, whose value the file holds as plain text, so an add can copy it on the host. Never a value. */
  valuesInFile: string[]
  /** A command whose program the host does not find on its PATH or at its path. */
  commandMissing?: boolean
}

/** One config file the host found, with the number of servers it read, or why it could not read it. */
export interface FoundFile {
  file: ConfigFileKind
  scope: 'user' | 'project'
  path: string
  servers: number
  problem?: string
}

/** The answer of `integrationFoundList`: the found servers, and each config file that is there. */
export interface FoundServerList {
  servers: FoundServer[]
  files: FoundFile[]
  /** The caller is a host administrator: they may test a found server and change its files (§8.8). Absent from a host before §8.8. */
  mayChange?: boolean
  portScan?: FoundPortScan
}

/** `projectPath`: also read that project's files. `refresh`: read the files again, not the answer of the last 10 seconds. */
export const integrationFoundListRequestSchema = z.object({
  projectPath: z.string().min(1).max(4096).optional(),
  refresh: z.boolean().optional(),
}).strict()
export type IntegrationFoundListRequest = z.infer<typeof integrationFoundListRequestSchema>

/**
 * Discover the MCP servers in the config files of this host and of each other
 * host it reaches for the caller (§8.9). `discoveryId` is the client's: each host's answer comes as one
 * `integration.discovered` event with it, as soon as that host answers.
 * `projectPath` is a path on this host, so only this host reads it.
 */
export const integrationDiscoverRequestSchema = z.object({
  discoveryId: z.string().min(1).max(128),
  projectPath: z.string().min(1).max(4096).optional(),
  refresh: z.boolean().optional(),
}).strict()
export type IntegrationDiscoverRequest = z.infer<typeof integrationDiscoverRequestSchema>

/** One host a discovery asks. `hostId` is null for the host that runs the discovery. */
export interface DiscoveredHost {
  hostId: string | null
  label: string
}

/** The answer of `integrationDiscover`: every host the discovery asks, this host first. Their lists come as events. */
export interface IntegrationDiscovery {
  hosts: DiscoveredHost[]
}

/** What one host answered: its list, why it failed, or that it is older than found servers. */
export type DiscoveredHostResult =
  | { kind: 'loaded'; list: FoundServerList }
  | { kind: 'failed'; message: string }
  | { kind: 'unsupported' }

/** One host's answer to one discovery (§8.9), sent to the client that asked only. It names the host, so it can come before the discovery's answer. */
export interface IntegrationDiscoveredEvent {
  discoveryId: string
  host: DiscoveredHost
  result: DiscoveredHostResult
}

/** A host of a discovery: the action goes there through this host. Absent: this host. */
const foundHostIdSchema = z.string().min(1).max(200).optional()

/**
 * Add a found server, or take the change of a `changed` one (§8.3). The host
 * reads the files again and refuses another fingerprint. `useFileValues`: copy
 * the values the file holds into the caller's connection, on the host.
 */
export const integrationFoundAddRequestSchema = z.object({
  foundId: z.string().min(1).max(128),
  fingerprint: z.string().min(1).max(128),
  hostId: foundHostIdSchema,
  projectPath: z.string().min(1).max(4096).optional(),
  useFileValues: z.boolean().optional(),
}).strict()
export type IntegrationFoundAddRequest = z.infer<typeof integrationFoundAddRequestSchema>

/** `found-changed`: the file changed after the person saw it, so nothing was saved; read the list again. */
export type IntegrationFoundAddResult =
  /**
   * `needsValues`: a command whose environment values the person must still
   * give (the file gave none for some name, or they chose not to copy them).
   * The client opens the values form of the new row (§7.7, §8.3 step 4).
   */
  | { kind: 'saved'; integration: Integration; needsValues?: boolean }
  | { kind: 'found-changed' }

/** One entry of one file, as the list named it: the host finds it again and never uses the client's path. */
const foundPlaceRefSchema = z.object({
  file: z.enum(CONFIG_FILE_KINDS),
  path: z.string().min(1).max(4096),
  name: z.string().min(1).max(200),
}).strict()
export type FoundPlaceRef = z.infer<typeof foundPlaceRefSchema>

/** Start a found server once, read its tools, and stop it (§8.8). Nothing is saved. */
export const integrationFoundTestRequestSchema = z.object({
  foundId: z.string().min(1).max(128),
  fingerprint: z.string().min(1).max(128),
  hostId: foundHostIdSchema,
  projectPath: z.string().min(1).max(4096).optional(),
}).strict()
export type IntegrationFoundTestRequest = z.infer<typeof integrationFoundTestRequestSchema>

export type IntegrationFoundTestResult =
  | { kind: 'tools'; tools: IntegrationToolSummary[] }
  | { kind: 'found-changed' }

/**
 * Change a found server in one of its files (§8.8): turn it off or on for the
 * tool that keeps the file, or delete the entry. The host reads the files
 * again and refuses another fingerprint.
 */
export const integrationFoundChangeRequestSchema = z.object({
  foundId: z.string().min(1).max(128),
  fingerprint: z.string().min(1).max(128),
  hostId: foundHostIdSchema,
  projectPath: z.string().min(1).max(4096).optional(),
  place: foundPlaceRefSchema,
  change: z.enum(['turn-off', 'turn-on', 'delete']),
}).strict()
export type IntegrationFoundChangeRequest = z.infer<typeof integrationFoundChangeRequestSchema>
export type IntegrationFoundChange = IntegrationFoundChangeRequest['change']

export type IntegrationFoundChangeResult = { kind: 'saved' } | { kind: 'found-changed' }

/**
 * The catalog's categories as Solus shows them. The feed's own category names
 * are few and inconsistent, so each Solus category gathers several of them.
 * Most entries have none and are listed under All only.
 */
export const catalogCategoryIdSchema = z.enum(['productivity', 'code', 'data', 'knowledge', 'design', 'communication', 'sales', 'finance', 'health'])
export type CatalogCategoryId = z.infer<typeof catalogCategoryIdSchema>

interface CatalogCategory {
  id: CatalogCategoryId
  label: string
  /** The feed's category names it gathers, in lower case. */
  feed: readonly string[]
}

/** In the order the MCP page lists them. */
export const CATALOG_CATEGORIES: readonly CatalogCategory[] = [
  { id: 'productivity', label: 'Productivity', feed: ['productivity', 'project-management', 'collaboration', 'automation'] },
  { id: 'code', label: 'Code and CI', feed: ['code', 'developer-tools', 'devtools', 'version-control', 'hosting', 'api', 'write code'] },
  { id: 'data', label: 'Data and analytics', feed: ['data', 'analytics', 'database', 'observability'] },
  { id: 'knowledge', label: 'Docs and knowledge', feed: ['documentation', 'knowledge-base', 'search', 'web-scraping'] },
  { id: 'design', label: 'Design', feed: ['design', 'creative'] },
  { id: 'communication', label: 'Communication', feed: ['communication'] },
  { id: 'sales', label: 'Sales and marketing', feed: ['sales-and-marketing', 'marketing', 'commerce', 'e-commerce', 'business', 'write copy'] },
  { id: 'finance', label: 'Finance', feed: ['financial-services', 'payments'] },
  { id: 'health', label: 'Health and science', feed: ['life-sciences', 'health'] },
]

/** True when the entry is in the Solus category. */
export function catalogEntryInCategory(entry: Pick<CatalogEntry, 'categories'>, categoryId: CatalogCategoryId): boolean {
  const feed = CATALOG_CATEGORIES.find((category) => category.id === categoryId)?.feed ?? []
  // A Solus catalog entry names the Solus category itself; a feed entry names the feed's.
  return entry.categories.some((name) => {
    const normalized = name.trim().toLowerCase()
    return normalized === categoryId || feed.includes(normalized)
  })
}

export const integrationCatalogListRequestSchema = z.object({
  query: z.string().trim().max(200).optional(),
  /** Only the entries of one Solus category. */
  category: catalogCategoryIdSchema.optional(),
  /** The first entry of the page, in popularity order. */
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(500).optional(),
}).strict()
export type IntegrationCatalogListRequest = z.infer<typeof integrationCatalogListRequestSchema>

/** One page of the catalog. `total` counts every entry that matches the query. */
export interface CatalogPage {
  entries: CatalogEntry[]
  total: number
}

/** An integration or its tool list changed; read it again by id. */
export interface IntegrationChangedEvent {
  integrationId: string
  change: 'created' | 'updated' | 'removed' | 'tools' | 'facts'
}

/**
 * Per-person sign-in (§4). `needs-sign-in`: a refresh failed or the server
 * answered 401; the person signs in again. `cloud-unreachable`: the connection
 * lives in the account and Solus Cloud did not answer (plans/020 §5.2).
 * `needs-solus-sign-in`: the connection lives in the account and no Solus sign-in
 * lets this host read it; the person signs in to Solus, not to the server.
 */
export const integrationConnectionStatusSchema = z.enum(['connected', 'needs-sign-in', 'error', 'cloud-unreachable', 'needs-solus-sign-in'])
export type IntegrationConnectionStatus = z.infer<typeof integrationConnectionStatusSchema>

/**
 * The caller's own connection to one integration. It never carries the token:
 * the token stays in the host secret store (§4.1 rule 3).
 */
/** The account every person's first connection to an integration is (§13.3). */
/**
 * The input Solus adds to a tool when the person has several accounts (§13.3).
 * Prefixed, so a server's own `account` argument still reaches the server.
 */
export const ACCOUNT_INPUT = 'solus_account'

export const DEFAULT_INTEGRATION_ACCOUNT = 'default'

/** True for the person's first account. A host from before §13.3 sends no `accountId`: its one connection is the first. */
export function isFirstIntegrationAccount(connection: { accountId?: string }): boolean {
  return !connection.accountId || connection.accountId === DEFAULT_INTEGRATION_ACCOUNT
}

export const integrationConnectionSchema = z.object({
  integrationId: z.string().min(1),
  /**
   * Which of the person's accounts on this integration (§13.3): `default` for
   * the first, a minted id for each one added after it. A host from before
   * this field sends none.
   */
  accountId: z.string().min(1).max(64).default(DEFAULT_INTEGRATION_ACCOUNT),
  status: integrationConnectionStatusSchema,
  /**
   * Where the credential lives (plans/020-agent-profile.md §5): on this host, or
   * in the person's account, from which the host reads an access token per call.
   * `cloud-unreachable` is a `cloud` connection whose cached token ran out while
   * Solus Cloud did not answer; it is not a sign-in problem.
   */
  source: z.enum(['host', 'cloud']),
  label: z.string().nullable(),
  /** The account the server reported at `initialize`, when it reported one. */
  info: z.object({
    displayName: z.string().optional(),
    email: z.string().optional(),
    avatarUrl: z.string().optional(),
  }).nullable(),
  error: z.string().nullable(),
  updatedAt: z.string(),
})
export type IntegrationConnection = z.infer<typeof integrationConnectionSchema>

/**
 * True when the person must act before the connection works again: sign in to
 * the server again, retry after an error, or sign in to Solus. A cloud that
 * does not answer is not theirs to fix, so it does not count.
 */
export function connectionNeedsAttention(connection: Pick<IntegrationConnection, 'status'>): boolean {
  return connection.status === 'needs-sign-in' || connection.status === 'error' || connection.status === 'needs-solus-sign-in'
}

/**
 * `waiting`: the host waits for the browser (§4.3). `callback` finishes on the
 * host's `/oauth/integration/callback`; `redirect-url` asks for the address the
 * browser ends on, for a browser that cannot reach the host. The end arrives as
 * `host.integrationAuthFinished`.
 * `token`: the integration takes a key; the card collects it and calls
 * `integrationConnectSubmit` with `id`.
 * `connected`: nothing to do in the browser (client credentials, or already connected).
 */
export const integrationConnectStartResultSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('waiting'),
    flowId: z.string().min(1),
    url: z.string().min(1),
    input: z.enum(['callback', 'redirect-url']),
    expiresAt: z.string(),
  }),
  /** `accountId`: the account the key is for, so the submit names it (§13.3). */
  z.object({ kind: z.literal('token'), integrationId: z.string().min(1), accountId: z.string().min(1).optional() }),
  /**
   * A `stdio` integration with `auth.kind: 'env'` (mcp-first-class.md §7.6): the card asks
   * for one value for each name and calls `integrationConnectSubmit` with `id`
   * and `values`. A saved value is never read back.
   */
  z.object({ kind: z.literal('env'), integrationId: z.string().min(1), accountId: z.string().min(1).optional(), names: z.array(z.string().min(1)) }),
  /**
   * A `cli` integration (docs/plans/atlassian-cli-server.md §13): its setup has
   * steps of its own, which the client reads and drives with `integrationCliSetup`.
   */
  z.object({ kind: z.literal('cli'), integrationId: z.string().min(1) }),
  z.object({ kind: z.literal('connected'), connection: integrationConnectionSchema }),
])
export type IntegrationConnectStartResult = z.infer<typeof integrationConnectStartResultSchema>

/** `callbackBaseUrl` is the origin the client reached the host on, as `googleConnect` takes it. */
export const integrationConnectStartRequestSchema = z.object({
  id: z.string().min(1),
  callbackBaseUrl: z.string().min(1).max(4096).optional(),
  /** The account to sign in again; left out, the first. */
  accountId: z.string().min(1).max(64).optional(),
  /** True to connect one more account (§13.3); the host names it. */
  newAccount: z.boolean().optional(),
}).strict()
export type IntegrationConnectStartRequest = z.infer<typeof integrationConnectStartRequestSchema>

/** One value of a `stdio` integration's variable or a `headers` integration's header. Every value is a secret (§7.1). */
export const integrationEnvValueSchema = z.object({
  name: z.union([integrationEnvNameSchema, integrationHeaderNameSchema]),
  value: z.string().max(32_768),
}).strict()
export type IntegrationEnvValue = z.infer<typeof integrationEnvValueSchema>

/**
 * Exactly one target: `flowId` with the address an OAuth flow's browser ended on
 * (`value`), or `id` with an API key for a `bearer` integration (`value`), or
 * `id` with the values of a `stdio` or `headers` integration (`values`, one for
 * each of its names, mcp-first-class.md §7.6).
 */
export const integrationConnectSubmitRequestSchema = z.object({
  flowId: z.string().min(1).optional(),
  id: z.string().min(1).optional(),
  /** With `id`: the account the key or the values are for; left out, the first. */
  accountId: z.string().min(1).max(64).optional(),
  value: z.string().trim().min(1).max(8192).optional(),
  values: z.array(integrationEnvValueSchema).max(64).optional(),
}).strict()
  .refine((request) => (request.flowId === undefined) !== (request.id === undefined), 'Give a flowId or an integration id, not both')
  .refine((request) => (request.value === undefined) !== (request.values === undefined), 'Give a value or values, not both')
  .refine((request) => request.values === undefined || request.id !== undefined, 'Environment values go with an integration id')
export type IntegrationConnectSubmitRequest = z.infer<typeof integrationConnectSubmitRequestSchema>

export const integrationConnectCancelRequestSchema = z.object({ flowId: z.string().min(1) }).strict()
export type IntegrationConnectCancelRequest = z.infer<typeof integrationConnectCancelRequestSchema>

/** One of the caller's accounts on an integration (§13.3); left out, the first. */
export const integrationAccountRequestSchema = z.object({
  id: z.string().min(1),
  accountId: z.string().min(1).max(64).optional(),
}).strict()
export type IntegrationAccountRequest = z.infer<typeof integrationAccountRequestSchema>

/**
 * The caller's connection changed. `connection` is null after a disconnect,
 * and `accountId` then names the account that went. Delivered to that
 * person's clients only.
 */
export interface IntegrationConnectionChangedEvent {
  integrationId: string
  accountId?: string
  connection: IntegrationConnection | null
}

/** A `waiting` sign-in ended. Delivered to the clients of the person who started it. */
export interface IntegrationAuthFinishedEvent {
  flowId: string
  integrationId: string
  outcome: 'connected' | 'failed' | 'cancelled'
  message?: string
}

/** An integration tool returned `CONNECTION_REQUIRED` (§4.1 rule 2); the card offers Connect. */
export interface IntegrationConnectNeeded {
  integrationId: string
  integrationName: string
  /** The Solus session whose turn is waiting on the connection. */
  sessionId: string
}

/** An agent asks the person for the address of a server that is not in the catalog. Both fields only prefill the card. */
export interface IntegrationCustomServerNeeded {
  /** The Solus session whose turn is waiting on the server. */
  sessionId: string
  name?: string
  url?: string
}

const SLUG_MAX_LENGTH = 40

/** The tool prefix for a name: lowercase `[a-z0-9]` runs joined by `-`, at most 40 characters, never empty. */
export function integrationSlug(name: string): string {
  const slug = (name.toLowerCase().match(/[a-z0-9]+/g) ?? []).join('-').slice(0, SLUG_MAX_LENGTH).replace(/-+$/, '')
  return slug || 'integration'
}

/** The Solus agent tool name for one upstream tool (§5.2.1): `<slug>__<tool>`. */
export function integrationToolName(slug: string, tool: string): string {
  return `${slug}__${tool.replace(/[^A-Za-z0-9_-]/g, '_')}`
}
