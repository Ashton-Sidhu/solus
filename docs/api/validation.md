# Solus API validation

## 2026-12-10: the SDKs, and each caller uses them

The work generated one TypeScript SDK for each document and converted the clients,
the hosts, the Lab, and the scripts of `solus-cloud`.

Passed:

- `bun run sdk:generate` makes no change after a run, and `bun run sdk:check` and
  `bun run api:check` pass.
- TypeScript, compared with the commit before the contract change: `packages/contracts`
  0 errors, `packages/client-core` 1 (before 1), `packages/server` 133 (133),
  `packages/workspace-ui` 304 (304), `apps/client` 17 (17), `apps/desktop` 155 (156),
  `packages/lab` 20 (33). The errors that stay are older than this work.
- In `solus-cloud`: `bun run check` (70 routes, 0 problems, 0 type errors).
- Temporary tests, deleted after the run: the boot modules of the server load; the
  Solus API SDK against the real router over HTTP and over the socket path (creates,
  keys, versions, conflicts, pages, deletes, problems); the binding of the two SDKs;
  the change of `personal_documents` on a database with old rows.
- The Lab with a personal host and its own issuer: 17 scenarios on this tree and on
  the commit before. The two runs have the same results: 100 checks pass and 15 fail,
  with the same messages. The failures are older than this work. The two causes that the
  messages show most are a cloud machine that does not answer `/health` and
  `UNAUTHORIZED` at a socket.

Not run: the Lab against a local Solus cloud and the end-to-end scripts of
`solus-cloud` (they need a dev server), a build, interactive QA, a real phone, and the
real mobile typecheck. The mobile files were checked without the mobile
`node_modules`, and they have no new error.

## 2026-12-10: the two contracts follow one set of API rules

The work changed the contract and the server side of the Solus API and of Solus
Cloud. The section above has the conversion of the callers.

Passed:

- `bun run api:generate` and `bun run api:check`.
- Both documents are valid OpenAPI 3.1. Two independent validators agree:
  `@seriousme/openapi-schema-validator`, and Redocly CLI with its `recommended`
  rules (no errors, and one warning for each document: there is no license).
- TypeScript: `packages/contracts` has no errors.
- In `solus-cloud`: `bun run check` (no type errors; `check-api` compares 70
  routes with the registry and finds no problems) and the migration check.
- Temporary tests of the router, the agent tools, and the API mode: problem
  bodies, status codes, idempotency keys, versions, cursors, links, admissions,
  and Insights. Temporary tests of the Solus Cloud routes on an in-process
  PostgreSQL. Each answer was parsed with its contract schema. The tests are
  deleted, as the repository rules say.

Not run: a build, a dev server, interactive QA, the Lab, the end-to-end scripts
of `solus-cloud`, and the record API on a PostgreSQL server.

## 2026-09-28: the record API

Verified against isolated fixtures. No live Solus database, user
credentials, or provider accounts were used. No application build, deployment,
or interactive client run was performed.

### Passed

- Generated contract drift check: `bun run api:check`.
- TypeScript checks of `packages/contracts` and `packages/client-core`; the
  `packages/server` and `packages/lab` checks report only errors that predate
  this work, in files this work does not touch.
- Targeted lint of the contract, admission, data, HTTP, boot, client, and lab files.

The tests cover offline paired-source admission and revocation, cloud refusal of
local credentials, source-expiry bounds, organization override rejection,
credential renewal, client context changes, per-record privacy before LIMIT,
shared-work editor/owner rules, idempotency/conflicting keys, stale writes,
transaction rollback and deferred events, read-only provider works, conditional
work polling, complete Unicode transcript fragments, a cursor that keeps its
first page's Insights window, a borrowed cursor showing only the caller's own
records, one source grant spent across service replicas, and the
data-only service booting without execution handlers.

### Not run

- PostgreSQL runs of the same suite; the previous verification ran them on a
  disposable PostgreSQL 17 container and the SQL these tests exercise is unchanged.
- The Lab scenarios (`packages/lab`), which need `bun run build:test`. They were
  moved from the removed record RPC methods to the record API and type-check; a
  refused resource now reads `NOT_FOUND` and a guest's list holds only their resource.
- Interactive desktop, web, and mobile QA.
