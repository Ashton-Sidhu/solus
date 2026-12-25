# Server services

Adapted from T3 Code's internal docs (MIT).

The Solus server is plain TypeScript on Node: classes and modules wired together by hand, not Effect. Several transports reach the same capabilities: WebSocket RPC through [`SolusServer`](../../packages/server/src/transport/server.ts), the Solus API over HTTP, [agent tools](../../packages/server/src/execution/agents/tools/), automations, and webhooks. This page holds the rules for writing server features so each of them gets the same behavior.

## Where a feature lives

A server capability is a method on the class or module that owns its domain, such as [`SessionFolders`](../../packages/server/src/execution/sessions/session-folders.ts) or [`projectsFor`](../../packages/server/src/data/projects/projects.ts). Extend the owner that already exists; add a new one only when none does.

A handler in [`transport/handlers`](../../packages/server/src/transport/handlers/) parses its arguments with Zod, calls one service method with the caller's actor, and returns the result. Filesystem, Git, process, or database work, multi-step dispatch, retries, and rollback belong in the service.

```ts
// project-handlers.ts: a thin handler
server.register('sessionAttachFolder', ([sessionId, path], ctx) => {
  return sessionFolders.attach(sessionIdSchema.parse(sessionId), folderPathSchema.parse(path), 'attached', ctx.actor, { byName: true })
})
```

The reason is reach. A user triggers a capability from a client, an agent reaches it through a tool, and automations and webhooks run it unattended. Some agent tools [call RPC methods](../../packages/server/src/execution/agents/tools/person-rpc.ts) through `server.handle` with the turn's principal, so they get exactly the handler's behavior and authorization. Logic written into one handler is missing from every other path.

Handlers do not authorize the method themselves. [`SolusServer.handle`](../../packages/server/src/transport/server.ts) checks the method's plane and [permission](../../packages/server/src/admission/access-policy.ts) for the caller's principal before it runs the handler. A new method needs a permission in [`permissions.ts`](../../packages/contracts/src/permissions.ts) and a plane in [`rpc-planes.ts`](../../packages/contracts/src/rpc-planes.ts); the type check fails without them.

## Shape of a service

- **Composition root.** [`boot-core.ts`](../../packages/server/src/boot-core.ts) and [`boot-server.ts`](../../packages/server/src/boot-server.ts) construct services and pass them to each `register…Handlers(server, deps)` call. Prefer constructor and parameter dependencies. Handlers take the narrowest dependency they use, such as `Pick<SessionFolders, 'attach' | 'detach'>`, so tests can supply a small fake.
- **Process-wide setters.** A few services are installed at boot through `use…` or `set…` functions and read from module state. Code that reads one must handle its absence: it is unset in tests and on a server that does not boot that part, and the right answer is usually a clear "not available on this host" error.
- **Exports.** `bun run knip:check` checks the full workspace. An export with no importer fails it, so keep helpers private unless another module imports them.

## Caller identity

Every handler receives `ctx.actor`. Pass it into the service; never substitute `HOST_ACTOR` for a caller. Data accessors are scoped by actor, and the host actor's system principal [reads every organization's records](../../packages/server/src/admission/principal.ts). A request made as the host on someone's behalf can read or write another organization's data.

`SolusServer.handle` also runs the handler inside the caller's [acting scope](../../packages/server/src/execution/seats/acting-identity.ts), which decides whose provider login, Git identity, and secrets a launched process uses. The scope follows async context, not the object that registered a callback. Boot runs in the host's scope. Work that starts for a person outside a request, such as a turn, an automation, or a webhook, enters that person's scope with `withActorScope`. A process launch with no scope throws `NoActingScopeError` rather than falling back to the host.

## Database

[`getDatabase()`](../../packages/server/src/db/database.ts) returns one interface over SQLite or Postgres. Tables in [`postgres.ts`](../../packages/server/src/db/schema/postgres.ts) exist on both engines, so write their queries with Drizzle's `sql` in a form both accept. [Host tables](../../packages/server/src/db/host-tables.ts) live only in the host's SQLite file, even when ported tables use Postgres; read them with `getDb()`. A schema change needs a migration for every engine: run `bun run db:generate --name <name>` and review each generated file, because a migration runs once on every existing database.

- **Transactions hold the database.** SQLite has one connection, and an async transaction holds it from `BEGIN IMMEDIATE` to `COMMIT`. Other transactions queue behind it, and statements from unrelated work that run during its awaits execute inside it and roll back with it. Never await network, provider, Git, or other slow work inside a transaction.
- **Side effects after commit.** Use `afterDatabaseCommit` for events and notifications that must not fire for a write that rolls back. Outside a transaction it runs immediately. A nested `transaction` call joins the outer one.

## Errors

- **Messages reach people.** The [WebSocket transport](../../packages/server/src/transport/websocket.ts) sends a thrown error's `message` to the client as is, and clients and agent tools show it. Write it for the user. Keep raw command output, credentials, and tokens out of it.
- **Codes need translation.** When a client must branch on a failure, give the error class a `code` from contracts (for example `SEAT_REQUIRED_CODE`) and add the class to the error mapping in `websocket.ts`. Any other error reaches the client with its message only and is logged as `rpc_handler_error`.
- **The Solus API is stricter.** Its [router](../../packages/server/src/transport/solus-api/router.ts) returns the status, code, and message of a `SolusApiError`. Apart from request validation, every other error becomes a generic 500 with no message, so throw `SolusApiError` for failures an API caller should see.

## Logging and the event loop

Follow the logging contract in [AGENTS.md](../../AGENTS.md#dev-logs): a stable snake_case event name, with ids and facts as fields. Three traps apply on the server:

- **Logs can leave the host.** A log call inside an active span is also [recorded as a span event](../../packages/server/src/logger.ts). Those events are stored in Insights and can be [mirrored](../../packages/server/src/sync/mirror/mirror-sinks.ts) to an organization's database. Log ids, counts, and categories, never prompts, file contents, command output, or secrets.
- **Debug logs record RPC arguments.** At debug level every call logs its arguments, except for the methods listed in `logClientRequest` in [`server.ts`](../../packages/server/src/transport/server.ts). Add a new method there when its arguments carry secrets or large payloads.
- **One event loop serves every client.** The database driver for SQLite is synchronous, and on desktop the host shares Electron's main process. Synchronous filesystem, Git, or database work in a handler stalls every session. At debug level a handler that blocks the loop logs `rpc_handler_blocked_loop`.

## Before you push

- Does any handler you touched do more than parse, call one service method, and return?
- Could an agent tool or an automation use this capability? If not, is that deliberate?
- Did you pass the caller's actor, not `HOST_ACTOR`?
- Does any transaction await slow work?
- Did `bun run check:changed` pass?
