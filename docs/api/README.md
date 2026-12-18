# Solus API

Two generated contracts describe the HTTP APIs of Solus:

| Document | Served by | Content | Source |
| --- | --- | --- | --- |
| [openapi.json](openapi.json) | A Solus host and the Solus API, at `GET /v1/openapi.json` | Works, sessions, links, notifications, session admissions, Insights | `packages/contracts/src/solus-api/` |
| [cloud-openapi.json](cloud-openapi.json) | Solus Cloud, at `GET /v1/cloud-openapi.json` | Account, vault, hosts, organizations, policies, shared projects, organization Insights, published apps, outside services | `packages/contracts/src/cloud-api/` |

Run `bun run sdk:generate` after a contract change: it makes the documents and
[the TypeScript SDKs](#the-typescript-sdks). `bun run api:generate` makes only the
documents, and `bun run api:check` finds a document that is not up to date. Do not
edit the JSON files by hand. See
[routes](routes.md) for the list of operations.

## The contract rules

Both documents are OpenAPI 3.1. `packages/contracts/src/openapi-document.ts`
makes them from a registry of operations, and it stops when a body or a response
has no named schema.

- **Paths** name resources with plural nouns. An action that is not a change of a
  resource is a `POST` to a noun or to a verb below the resource
  (`/hosts/{hostId}/start`).
- **Operation ids** are verb and noun, and they are the method names of an SDK:
  `listWorks`, `getWork`, `createWork`, `updateWork`, `deleteWork`.
- **Errors** are RFC 9457 problem details with the media type
  `application/problem+json`: `type`, `title`, `status`, `detail`, `code`,
  `requestId`, and `errors` for the fields that are not valid. A program reads
  `code`. The codes are in lower case with `_`, and each document has the list of
  its codes.
- **Lists** answer `{ items, nextCursor }`. Send `nextCursor` back as `cursor` to
  get the next page. `nextCursor` is `null` on the last page. A cursor is opaque.
- **Times** are RFC 3339 strings in UTC. Two fields of the host directory,
  `lastConnected` and `seenAt`, are still milliseconds: the host list that a
  device saves has the same fields.
- **Versions.** A record that clients change has an opaque `version`, and the
  answer has the same value in `ETag`. A change sends it in `If-Match`. A request
  with no version answers 428 `version_required`. An old version answers 412
  `stale_version`.
- **Creates** need an `Idempotency-Key` of 16 to 128 characters. The same key with
  the same body answers the same record for 24 hours. The same key with a
  different body answers 409 `idempotency_conflict`. `createService` takes no key: its
  answer has secrets that Solus Cloud does not keep in clear text, so it cannot give the
  same answer again.
- **Strict input.** A body or a query with an unknown field answers 400
  `invalid_request`.
- **Security** is declared for each operation: an OAuth 2 access token, and in
  the Solus Cloud document also the browser session, the delegated token of a
  host, the control token of a host, and the token of an outside service. In the Solus Cloud registry, `access`
  is the one source for this. It has the kind of caller, the scope, the boundary
  (the organization or the host that the path names), and the minimum role. The
  document shows the scope as `x-required-scope` and the role as
  `x-required-role`, and the hook of Solus Cloud denies from the same `access`.

### Where the Solus Cloud contract lives

The source is in this repository, and not in `solus-cloud`, for three reasons.
The schemas of these routes were already here, because the clients and the hosts
use them. Solus never imports `solus-cloud`, so a client can only use a contract
that is here. And `solus-cloud` can read the public contracts of Solus. The
server hook of `solus-cloud` reads the access, the headers, the query, and the body
of each operation from this registry before a route runs, and `bun run check:api`
there compares the registry with the route files.

## The TypeScript SDKs

Each document has one generated TypeScript SDK in `packages/client-core/src/sdk/`.
`solus` and `solus-cloud` call the two APIs only through these SDKs.

| API | Import | Class | A failure |
| --- | --- | --- | --- |
| Solus API | `@solus/client-core/sdk/solus-api` | `SolusApi` | Throws `ApiRequestError` |
| Solus Cloud | `@solus/client-core/sdk/cloud-api` | `SolusCloudApi` | Is a value: `{ kind: 'problem' \| 'invalid-response' \| 'signed-out' \| 'unreachable' }` |

`valueOf` from `sdk/cloud-api` gives the value of a Solus Cloud result, or throws
`ApiRequestError`.

```ts
import { httpClient } from '@solus/client-core/http-request'
import { pages, solusApi } from '@solus/client-core/sdk/solus-api'

const solus = solusApi(httpClient({ baseUrl, token: async () => accessToken }))
for await (const { items } of pages((cursor) => solus.listWorks({ query: { limit: 50, cursor } }))) show(items)
await solus.updateWork({ path: { workId }, body: { title: 'Plan' }, version: work.version })
```

```ts
import { cloudApi } from '@solus/client-core/sdk/cloud-api'

const cloud = cloudApi(httpClient({ baseUrl: cloudOrigin, token: async () => accessToken }))
const renamed = await cloud.updateOrganization({ path: { organizationId }, body: { name }, version })
if (renamed.kind === 'ok') show(renamed.value)
else if (renamed.kind === 'problem' && renamed.code === 'stale_version') readAgain()
```

### Generate and check

| Command | Use |
| --- | --- |
| `bun run sdk:generate` | After a contract change. It makes the two documents again, and then the two SDKs. |
| `bun run sdk:check` | Fails when a generated SDK is not the same as its document. |

The generator is [Kubb](https://kubb.dev) with its TypeScript and fetch plugins, at
exact versions. Its configuration is `packages/client-core/kubb.config.ts`. It needs
Node 22.22 or later. Do not edit the files in `src/sdk/generated/`. If a method has the
wrong shape, change the contract source and generate again.

The generated files are in Git. The consumers read them as source, so an install of
the repository, the separate install of the mobile app, and `solus-cloud` do not need
the generator or its Node version. A contract change shows its SDK change in the same
review.

### The binding

The hand-written files are `api-client.ts` (the shared rules), `event-stream.ts` (the reader of an
event stream), `throwing-client.ts` (the client of the Solus API), `result-client.ts` (the client of Solus Cloud), `solus-api.ts`,
and `cloud-api.ts`. They have no type assertion. They have these rules:

- The caller supplies the transport. Over HTTP it is `httpClient`, which has the
  token, the time limit, the abort signal, and one retry with a new token after a
  401. `solusApiOverSocket` sends the same requests through `solusApiRequest` on the
  socket of a host.
- `version` becomes `If-Match`, and `knownVersion` becomes `If-None-Match`. A call
  with `knownVersion` can answer `{ kind: 'not-modified' }`.
- A create gets a random `Idempotency-Key`. A caller that can send the same create
  again after a restart supplies its own `idempotencyKey`.
- The client finds the operation in the registry by its method and path. The contract
  schema of the operation decodes each answer, so a field that is not in the contract
  does not reach the caller. A wrong answer is `invalid-response`.
- `pages` reads all pages of a list.

### Requests that are not in the SDKs

These protocols are between two parts of Solus, and no document describes them: the
delivery of a host (`/runner/*`), the session repositories, the OAuth token endpoint,
the app Worker, the control API of the cloud machine Worker in `solus-cloud`, and the
member list that this Worker reads (`/internal/host-worker/…` in `solus-cloud`).

The host and the Solus API use one schema for each `/runner/*` route. The path, the
request, the answer, and the refusal are in `runner-delivery.ts` and
`session-repositories.ts` of `@solus/contracts`. The server parses the request with it,
and the host parses the answer with it.

## Outside services

An outside service is software that is not Solus, such as a task tracker, and that starts
Solus sessions ([plan 039](../../plans/039-service-runs.md)). An organization registers it.
A person of an organization then installs it, and chooses the projects, the hosts, the
highest permission mode, and the limits. This person is the sponsor: the service acts for
them, and only in what they chose.

[Outside services](../outside-services.md) is the guide for the developer of a service: the
sign-in, the request, the statuses, the events, the callback, environment variables, and the limits. This
section has what a developer of Solus must know.

| Operation | Use |
| --- | --- |
| `startRun` | Starts a session or continues one. The answer is 202 with the run, before the work. |
| `getRun`, `listRuns`, `cancelRun` | A service with its token, or the sponsor and an admin with theirs. |
| `streamRunEvents` | The events as `text/event-stream`. The stream reads the database when a run changes, and makes no query while it is idle. |
| `getRunTrace` | The turns of a run from the organization Insights, for a service with `runs:trace`. |

- The token of a service comes from `POST /api/auth/oauth2/token` with `client_credentials` and
  one installation as `resource`. It only says who calls. Each operation reads in its query if the
  installation is live, if the sponsor is still a member, and if the service still exists. A revoke
  thus stops a token that is not expired. No host, no Solus API, and no operation that is only
  for a person accepts this token.
- An operation with `eventData` in the registry answers an event stream. The generated SDK gives a
  typed reader for it: `streamRunEvents({ path, lastEventId, signal })` gives the events, or `null`
  for 204. Each event is decoded with the contract.
- Solus Cloud sends a callback for `waiting_for_input` and for each end status, with a Standard
  Webhooks signature. The callback has the same body as an event of the stream.

For a new session, give `hostId` or allow Solus Cloud to make a machine. Each continuation
uses the original host. The caller can specify `agent.provider` and the model, effort and mode.
The host resolves any omitted options and checks the agent credentials.

A host asks Solus Cloud for its runs: it holds `streamHostSignals` open, takes the runs with
`claimRuns`, and reports with `reportRunEvents`. Solus Cloud signs a token for each run. The
host verifies it, checks the sponsor, the policy, and the sign-in of the agent, and starts no
work before Solus Cloud confirms that the run is its run.

- The session is an ordinary session of the sponsor, with the name of the service as its
  starter. The sponsor can open it, write in it, stop it, and archive it. A prompt of the
  service shows its name, and nobody edits it in the queue.
- A turn of a service has a small set of Solus tools, the MCP servers of the project, and no
  personal connections and no MCP servers of the agent program. A turn of a person has all.
- `session.onBusy` says what happens when the session works: `queue`, `steer` (only into a turn
  of a service, with the same model and mode), or `reject`.
- `agent.onInputRequest` says what happens when the agent asks: `wait` for the sponsor for at
  most 24 hours, `deny` and continue, or `fail`.
- The host sends complete messages, the start and the end of each tool, and each output as events.
  Tool events omit input and output. Agent messages can include printed environment values.
- The host checks the object of `output.schema` before it reports `completed`. Solus Cloud refuses
  a schema with a reference to another document, with a recursion, or over the limits, and the host
  refuses one that does not compile.

## Scope and ownership

There are no task record routes: GitHub and Jira own every task
([tasks](../tasks.md)), and the API stores only what Solus attaches to a task.
`POST /v1/links` names a task by its task key. See [Plan 008](../../plans/008-workspace-http-api.md).
There is no GitHub PR proxy, automation API, SQL endpoint, aggregate query, or
caller-supplied organization selector. The API has no activity routes: no client used them.

The notifications of a person are below `/v1/me/notifications`. A notification is one
subject, such as a session, with its events. `GET /v1/me/notifications/{notificationId}`
has the events, and a `PATCH` sets `read` and `done`. A notification of a session or a
work shows only when the caller can open the record and the credential has the read scope
of it. The Solus clients read notifications with the RPC methods of the host
([notifications](../plans/notifications.md)).

Covered record methods now use HTTP in the shared desktop/web/mobile connection
client. Their previous RPC handlers and registry entries are removed. Agent work
tools call the same authorized data operations in-process. Agent task tools
write to GitHub or Jira with the acting person's connection; they do not call
this API. Claude,
Codex, and OpenCode receive these provider-neutral tools through admitted turn
context. A member's tools cannot fall back to host authority.

Existing RPC remains for execution and events, task reads and writes on the provider, task comments, the task sidebar
snapshot, work annotations/sharing/provider sync, and rich session history.
These operations are outside this small HTTP contract. The API's text projection
does not replace the rich conversation renderer. The desktop still runs its
combined server in the existing process; no additional desktop subprocess starts.

## Authentication

A Solus client (desktop, web, or mobile) sends its record requests over the
socket it already holds, with the `solusApiRequest` RPC. The request is the same
`/v1` request, without a bearer: the socket's principal is its authority. The
host runs it through the same routes, schemas, and operations as HTTP. It holds
that principal to the rules of an HTTP bearer: a revoked device, an expired token,
and the host itself are refused with `401`. A record request costs one round trip.

Every record request over HTTP needs a bearer, including loopback requests. The
bearer is the caller's own credential; there is no second credential to exchange it
for (docs/plans/simplify-auth-and-sync.md §4.2). On the Solus API it is the access
token for our servers (`aud` includes `urn:solus:api`), or a host's delegated token.
On a host it is a paired device's session token, or an access token for that host.
Local pairing works without a cloud connection. The configured issuer and JWKS
verifier admit cloud and on-premises access tokens (plans/010-standard-oauth.md).

A person's token lists the organizations they may work in. A request names one in
the `Solus-Organization` header, and the API admits it only when the token lists it.
A delegated token names its one organization itself. The API derives the principal,
home, and organization from verified authority. A person's request has the client
scopes; a host's agent has every scope, and its writes are the agent's. A request
cannot choose a user or organization. Request bodies and queries are strict:
an unknown field, such as an organization selector, is rejected. Scopes restrict
operations; the operation itself checks them, so an in-process agent tool and an
HTTP caller cannot differ. Scopes do not replace resource ownership, sharing, or
parent access checks.

The query of each read decides what the caller sees (plans/038-access-in-the-query.md).
A record that the caller cannot see answers `404`, as a record that does not exist.
An owner or an admin of the organization sees all its records. A list and the record
behind it use the same rule, so each item of a list opens. A share with custom
permissions shows a session only when it holds `read.transcript`, and shows the
patch of a turn only when it also holds `read.diffs`.

An execution host does organization work with a **delegated token**
(plans/010-standard-oauth.md): the first time a person's organization work reaches
the host, the host trades the access token the person's client presented there for
its own tokens (OAuth token exchange, RFC 8693). The access token names the person
(`sub`), the organization, and the host as the actor (`act.host_id`). The host keeps
the refresh token and refreshes about every five minutes, only while it has work for
that person; each refresh is the live check that the person is still a member and
that the host still reaches the organization. A prompt carries no token. The
credential acts as that person's agent on that host: `PUT /v1/session-admissions/{sessionId}`
admits the Solus session before the provider starts, and the host's first report of
that session takes its owner from the admission. The runner routes accept only a
delegated token, and they deliver as the person it names.

A delegated token also stands for the person's own account connections (GitHub,
Google, Atlassian), also after their client has closed. The account plane checks,
at each use, that the person is still a member and that the host still reaches the
organization. `GET /v1/works/search` searches the title and content of the works
the caller can see.

Access tokens are bearer tokens: the API does not spend them, and it refuses one
that lives longer than the account plane's limit. Renewal is the client's next token.
Device revocation is checked on each request; guest access checks read the current
share. A link guest reaches records over its socket only. Account membership changes
take effect when the token expires, at the latest.

A host or organization change invalidates a client's context and rejects late
responses. External clients can use the HTTP API without a WebSocket connection.

```sh
curl "$SOLUS_URL/v1/works?limit=50" \
  -H "Authorization: Bearer $SOLUS_ACCESS_TOKEN" \
  -H "Solus-Organization: $SOLUS_ORGANIZATION_ID"
```

## Reads, writes, and scale

Lists use keyset cursors: default 50 and maximum 200 items, and an opaque
`nextCursor` that names the last row. The two searches are ranked, so their cursor
holds a position: at most 50 sessions and 20 works on a page. Work lists omit bodies. Resource
access is checked again on every page, so a cursor grants nothing by itself.
Repeating a page is safe, but pages are not a database snapshot of later edits
or deletions.

Insights has only GET list/get. The default range is seven days; a request may
cover at most 31 days. Filters match user, host, session, and provider exactly.
The returned window stays fixed across pages. SQL seeks by
`started_at DESC, host_id DESC, trace_id DESC`, with organization-prefixed indexes.
There is no COUNT, SUM, or scan into application memory. `getInsight` answers the
turn with its spans and events. Only scalar
measurements leave the attributes JSON. The individual Insight ID is an opaque
encoding of host and trace identity; use the returned `id`, not `traceId` alone.
Insights requires an organization member. A member gets the turns that they ran; an
owner or an admin gets every turn ([who sees which turn](../insights-visibility.md)).
It grants no transcript access. A host
that is not the Solus API answers 501 `not_supported`.
Local metrics retain the existing host Insights path.

Stored text is sliced in SQL and returned as ordered fragments. A continuation
includes sequence, offset, and revision. Clients reconstruct fragments in order;
a changed partial message requires a fresh read. Rich transcript hydration stays
on its existing authenticated RPC path.

The receipt of an `Idempotency-Key` and the record commit in one transaction.
The same key and input return the current authorized record. Work polling uses
`If-None-Match`: unchanged content returns
304 without loading or transmitting the document body.

Data responses are
`Cache-Control: no-store`. The HTTP body is capped before JSON parsing (16 MiB
for works, with smaller limits on the other routes and additional field bounds). Each replica admits
at most 32 concurrent API requests and eight per actor, with a minute budget of
300 per actor and 60 credential exchanges per source. Busy/rate responses carry
`Retry-After`. PostgreSQL requests have a five-second statement timeout and a
one-second lock timeout. These limits bound work; they are not a throughput SLA.

## Separate service

The standalone entry branches to `boot-solus-api.ts` for `SOLUS_API=1`
before loading the execution composition. It registers data HTTP routes, scoped
host socket events, stored-session reads, sharing, project directory, shared-prompt
relay, and runner intake. It creates no SessionRuntime, agent backends, browser
host, or automation scheduler. Host-owned execution and provider features stay
on an execution host.

Configure these deployment variables:

| Variable | Meaning |
| --- | --- |
| `SOLUS_API=1` | Start the API service composition |
| `DATABASE_URL` | PostgreSQL database; SQLite is allowed only as an explicit test setting |
| `SOLUS_CLOUD_ISSUER` | Trusted grant issuer |
| `SOLUS_CLOUD_JWKS_URL` | That issuer's public verification keys |
| `SOLUS_API_SIGNING_KEY` | At least 32 random bytes encoded as canonical base64; keep secret and share across replicas |
| `SOLUS_API_SERVICE_ID` | Stable service audience; defaults to the workspace audience |
| `SOLUS_DATA_DIR` | Service-owned data directory |
| `SOLUS_HOST`, `SOLUS_PORT` | Listener address and port |

Cloud and on-premises use the same composition and trust configuration. The
service is not an identity provider: an on-premises issuer must issue the existing
Solus grant contract. Use HTTPS at the deployment boundary. Rotate the shared key
to invalidate API credentials. Database migrations add paging indexes
and receipts; they do not publish or reassign existing records.

HTTP replicas can share credentials, receipts, and PostgreSQL records.
Live event delivery, presence, and the shared-prompt relay are process-local.
Use one service replica for the complete live workspace until a shared event and
relay transport is supplied. Horizontal HTTP reads alone do not solve live
workspace coordination. Rate budgets also apply per replica.

See [validation](validation.md) for executed checks and remaining verification.
