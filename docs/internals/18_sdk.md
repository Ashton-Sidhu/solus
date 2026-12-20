# SDK

Solus has two HTTP APIs, each with a typed client generated from its contract. For the routes, the schemas, and the authorization rule, see [docs/api](../api/README.md). This page covers why the SDK is built this way, how a contract change reaches the clients, and what breaks it.

## Two documents

- The **Solus API** ([contract](../../packages/contracts/src/solus-api/), [`openapi.json`](../api/openapi.json)) reads and changes records: works, sessions, links, notifications, and insights. A host serves it for its own records, and Solus Cloud serves it for an organization by running the same server in API mode ([`boot-solus-api.ts`](../../packages/server/src/boot-solus-api.ts)). One contract and one router let a client treat both alike.
- The **Solus Cloud API** ([contract](../../packages/contracts/src/cloud-api/), [`cloud-openapi.json`](../api/cloud-openapi.json)) covers the account: organizations, hosts, policies, the vault, shared projects, and published apps. Only Solus Cloud serves it.
- They are separate documents because a host implements the first and never the second. Both come from one builder, [`openapi-document.ts`](../../packages/contracts/src/openapi-document.ts), so they share their error responses (`application/problem+json`), their headers (`Idempotency-Key`, `If-Match`, `ETag`), and their conventions.

## Why generated

- Each operation is defined once, as an `ApiOperation` with Zod schemas. The same definition drives the server's routing and validation, the OpenAPI document, the generated client's types, and the client's runtime check of each answer. Nothing is written twice, so nothing drifts.
- The generated code is only types and call sites. The runtime is hand-written in [`api-client.ts`](../../packages/client-core/src/sdk/api-client.ts): it finds the contract operation for each call by method and path, sets the idempotency and version headers, and parses the answer with the operation's Zod response schema. An answer that does not match is an `invalid-response` failure, not a typed lie.
- The Solus API client throws `ApiRequestError` ([`throwing-client.ts`](../../packages/client-core/src/sdk/throwing-client.ts)). The Cloud client returns a result union ([`result-client.ts`](../../packages/client-core/src/sdk/result-client.ts)), so callers can turn signed-out and offline into states (`accountFailure` in [`cloud-api.ts`](../../packages/client-core/src/sdk/cloud-api.ts)). [`kubb.config.ts`](../../packages/client-core/kubb.config.ts) picks the runtime for each document.
- The Solus API client also runs over an authenticated host socket (`solusApiOverSocket` in [`solus-api.ts`](../../packages/client-core/src/sdk/solus-api.ts)). It sends the same request through the socket and refuses the answer when the organization or host changed while it was in flight.
- The clients are used by the desktop and web workspace, mobile, the host itself, and the Lab. A contract change reaches all of them.

## How a change flows

1. Change the operation or schema in the contract folder, and register any new body or response schema in the `components` of that folder's `openapi.ts`.
2. Implement it on the server. [`router.ts`](../../packages/server/src/transport/solus-api/router.ts) registers each Solus API operation by hand, for a host and for the organization's API alike. The Solus Cloud repository implements the Cloud API from these same operations.
3. Run `bun run sdk:generate`. It runs `api:generate` ([`generate-solus-api.ts`](../../scripts/generate-solus-api.ts)), which writes `docs/api/*.json`, and then kubb, which writes the clients.
4. Call the new method through `solusApi(...)` or `cloudApi(...)`.
5. Commit the contract, the documents, and the generated clients together. Verify with `bun run api:check` and `bun run sdk:check`.

The host serves `/v1/openapi.json` from the contract at runtime ([`http.ts`](../../packages/server/src/transport/http.ts)), not from `docs/api`. The committed documents are the input to kubb and a reference for readers.

## Never hand-edit

- `docs/api/openapi.json` and `docs/api/cloud-openapi.json`, which `api:generate` writes.
- [`packages/client-core/src/sdk/generated/`](../../packages/client-core/src/sdk/generated/). Kubb clears the folder on every run, and lint and knip skip it.

## Traps

- **Every body and response needs a named schema.** `api:generate` fails with "has no name in the API components" when an operation's body or response schema is not in the document's `components`. Register the exact schema object; an equal copy does not count. In the same way, each query field needs its own schema object, and each `:param` in a path needs an entry in `pathParameters`.
- **A new operation is not served until you route it.** The generated client gets the method at once, but a Solus API server answers 404 until `router.ts` registers it. A new Cloud API operation also needs its change in the Solus Cloud repository.
- **Two checks, two stages.** `api:check` compares the documents with the contract; `sdk:check` compares the generated clients with the committed documents, not with the contract. Run both. `sdk:generate` updates both.
- **Scoped checks skip generation.** Changes to `openapi-document.ts` and shared schemas can affect the generated documents even when no API contract file changed. Run both generation checks for these edits too.
- **The runtimes are kubb's client.** The generated `client.ts` imports its client functions and types from `throwing-client.ts` or `result-client.ts`. Keep the names it imports when you change those files.
