# Effect 4 app authoring

The generated project pins `effect@4.1.6`. Write the backend in `index.ts`. A page lives in `ui/` and is optional. A new project, the examples, the preview, and the active host use the same entry.

## Declare the app

```ts
import { Effect, Layer } from 'effect'
import { z } from 'zod'
import { App, Host, operations } from '@solus/app/effect'

const { query } = operations(Layer.empty)

export const app = App.layer({
  name: 'Session inspector',
  ui: false,
  operations: {
    caller: query({
      description: 'Identify the kind of caller that made this request.',
      input: z.object({}), output: z.string(),
    }, () => Effect.map(Host, host => host.caller.kind)),
  },
})
```

`App.layer` supplies the typed application definition with `Layer.succeed`. The host builds this Layer synchronously to read schemas, permissions, and triggers. It builds the operation's service Layer when that operation runs. Never read a connected account, start a fiber, or open a database at module scope. A descriptor must be readable before a user signs in.

`operations(Layer.empty)` yields `query` and `mutation`. Pass a domain Layer instead when handlers share a service. Each handler receives its decoded input and returns `Effect.Effect<Success, Failure, Requirements>`. The SDK provides that Layer and the current `Host` and runs the Effect. Keep the result JSON-compatible. The host validates the input and output with the published Zod schemas. An Effect failure ends the call and its message reaches the caller.

## Pick the exact call

| Need | Call | Result and lifetime |
|---|---|---|
| Sequence dependent work | `Effect.gen(function* () { … })`, then `yield* program` | Runs in order. A failed step skips the following steps. |
| Reuse a named operation | `Effect.fn('repositories.list')(function* (page: number) { … })` | A typed function that returns an Effect. Call it from production and tests. |
| Read host capabilities | `const host = yield* Host` | Per invocation. Use `host.caller`, `host.config`, `host.secrets`, `host.sql`, `host.files`, `host.tools`, `host.signals`, `host.models`, or `host.workflows`. |
| Inject an app service | `Context.Service<Self, Interface>()('app/Service')`, `Layer.succeed(Service, implementation)` | The call declares the service by yielding its key. Supply it with `operations(layer)`. Use `Layer.effect(Service, acquisition)` when construction itself requires Effect. |
| Combine independent services | `Layer.mergeAll(first, second)` | Supply the merged Layer to operations. Use `Layer.provide(dependency)` when one Layer requires another. |
| Transform a successful result | `Effect.map(program, value => …)` | A pure synchronous transformation. Use `Effect.flatMap(program, value => next(value))` when the transformation starts another Effect. |
| Report a recoverable failure | `yield* Effect.fail(new Error(message))` | Use a message with the action the user can take. Use `Effect.try(() => schema.parse(value))` for synchronous parsing that can throw. |
| Call an asynchronous API | `Effect.tryPromise({ try: signal => fetch(url, { signal }), catch: cause => … })` | Starts the request when the Effect runs. Supply the abort signal to APIs that support cancellation. Check the HTTP status before decoding. |
| Read a connected service | `yield* integration(slug, tool, input, outputSchema)` | Runs with the account selected by the declaration and caller. Validates the reply. Choose a tool supported by that account. |
| Read REST or GraphQL | `yield* requestJson(url, init, schema)` or `yield* graphql(url, document, variables, dataSchema, headers)` | Declare the host under `permissions.network`. The GraphQL helper rejects HTTP and GraphQL errors. For OpenAPI use the specified method, path, parameters, authentication, and response schema. |
| Use the current time | `yield* Clock.currentTimeMillis` | Import `Clock` from `effect`. Read the time in the starting mutation and pass the chosen day or deadline into a replayable workflow. |
| Run independent reads | `yield* Effect.all(programs, { concurrency: 4 })` | Preserves input order. Bound concurrency to the upstream service's limits. Keep dependent writes in order. |
| Test the same program | `Effect.provide(program, testLayer)`, then `await Effect.runPromise(…)` | Run at the test boundary. Inside a handler use `yield*` so the call retains dependencies and failures. |

See [service failures, deadlines, concurrency, and cleanup](effect-boundaries.md) for a complete typed HTTP read.

## Durable work

Use `workflow(options, input => Effect.gen(…))` and `const { step } = yield* Workflow`. A workflow has a run ID and steps. It reads and changes app data through `step.runQuery` and `step.runMutation`. Wrap these promises with `Effect.tryPromise`. Use `step.do` for a retryable external effect, `step.model` for a saved model result, and `step.sleep` for a wait that survives the runner stopping. `Effect.sleep` runs an in-memory timer. `Effect.retry` repeats an Effect in the current invocation. Neither records a Solus workflow step.

## Working examples

- [Repository browser](../examples/repository-browser/index.ts) injects a GitHub service. Its [page](../examples/repository-browser/ui/src/App.tsx) consumes the exact operation type and handles paging and failures.
- [Daily digest](../examples/daily-digest/index.ts) selects an app-owned connection, fixes a UTC day, saves step results, deduplicates a SQLite write, and emits a signal.
- [Incident inbox](../examples/incident-inbox/index.ts) handles a signed webhook, validates an input body, reads an uploaded file, and starts a model call.
- [Release lookup](../examples/release-lookup/index.ts) calls a REST endpoint described by OpenAPI, sends a typed GraphQL query with variables, and invokes a connected MCP tool under the caller's identity.

See [run the examples](examples.md) for setup and expected results.
