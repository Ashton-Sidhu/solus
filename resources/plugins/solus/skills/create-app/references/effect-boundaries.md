# Effect at a service boundary

Use the host's connected integration when it supports the operation. For a direct HTTP service, declare the remote host in `permissions.network` and its credential in `secrets`. Read the credential inside the call. This read shows how to distinguish missing authorization, an HTTP refusal, and an invalid response.

```ts
import { Data, Effect } from 'effect'
import { Host } from '@solus/app/effect'
import { z } from 'zod'

class RemoteStatus extends Data.TaggedError('RemoteStatus')<{ readonly status: number }> {}
class ServiceUnavailable extends Data.TaggedError('ServiceUnavailable')<{ readonly message: string }> {}
const Status = z.object({ state: z.enum(['ready', 'busy']) })

export const readStatus = Effect.fn('service.status')(function* () {
  const { secrets } = yield* Host
  if (!secrets.service) return yield* Effect.fail(new ServiceUnavailable({ message: 'Set Service token in Manage.' }))
  const response = yield* Effect.tryPromise({
    try: signal => fetch('https://status.example.com/v1/status', {
      headers: { Authorization: 'Bearer ' + secrets.service }, signal, redirect: 'error',
    }),
    catch: () => new ServiceUnavailable({ message: 'The status service could not be reached.' }),
  })
  if (!response.ok) return yield* Effect.fail(new RemoteStatus({ status: response.status }))
  const body = yield* Effect.tryPromise(() => response.json())
  return yield* Effect.try(() => Status.parse(body))
})

export const statusForPage = () => readStatus().pipe(
  Effect.timeout('10 seconds'),
  Effect.catchTag('RemoteStatus', failure => Effect.fail(new Error(
    failure.status === 401 ? 'Reconnect the status service.' : `Status service returned HTTP ${failure.status}.`,
  ))),
)
```

Replace the example URL with the app's fixed service endpoint. Keep bearer tokens scoped to that origin. For a read with a fixed output schema and no special status handling, `requestJson(url, init, Status)` already checks HTTP success and decodes the reply. For GraphQL, pass the document and variables separately to `graphql(url, document, variables, dataSchema, headers)`. GraphQL errors can arrive in an HTTP 200 response.

## Completion, failure, and cleanup

- `Effect.fail(error)` records an expected failure. `Effect.try` and `Effect.tryPromise` convert throwing APIs into the failure channel. Put the call inside the supplied function so it starts when the Effect runs.
- `Effect.catchTag('RemoteStatus', recover)` handles only that tagged error. A transport error and a schema mismatch still fail. Returning `[]` for either failure would make an outage look like an empty account.
- `Effect.timeout('10 seconds')` bounds the read. Forward the signal passed to `tryPromise` so an interrupted fetch can stop. An interrupted mutation may already have changed the remote service. Check its state or use a stable idempotency key before repeating it.
- `Effect.forEach(ids, readOne, { concurrency: 4 })` performs bounded independent reads. Keep the returned array small enough for the operation's output limit. Page the input before starting work.
- `Effect.acquireRelease(acquire, release)` registers cleanup in a scope. Use `Effect.scoped(program)` around an operation-local resource. Use a per-call Layer when multiple handlers share the acquisition code. Release a cursor, handle, or connection in its finalizer. Persist data needed by future invocations in SQLite or app files.
- `Effect.runPromise(program)` belongs at a client event or test boundary. The backend SDK runs an operation's Effect after supplying its host and domain services. Starting another runtime inside a handler can lose the caller's services and the enclosing scope.
