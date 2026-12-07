# Test the app you are building

Test the domain logic in isolation, then check the active app through the entry point that uses it. The SDK exports `testHost` from `@solus/app/testing`. It supplies an Effect Layer for one caller. Give it only the services the program reads. An attempt to use an unconfigured database, file store, model, signal, or workflow service fails the test.

The following check runs the repository browser's actual `list` Effect. A fixture Layer supplies its directory service. A second Layer supplies the caller. It checks both a successful read and a refused caller without contacting GitHub.

```ts
import assert from 'node:assert/strict'
import { Effect, Layer } from 'effect'
import { Host } from '@solus/app/effect'
import { testHost } from '@solus/app/testing'
import { Directory, list } from '../index'

const fixture = Layer.succeed(Directory, {
  list: () => Effect.gen(function* () {
    const { caller } = yield* Host
    if (caller.kind !== 'ui' || !caller.user) return yield* Effect.fail(new Error('Sign in to view repositories.'))
    return [{ full_name: caller.user.id + '/service', private: true }]
  }),
})
const program = list(1).pipe(Effect.provide(fixture))
for (const id of ['member-a', 'member-b']) {
  const signedIn = testHost({ caller: { kind: 'ui', user: { id, name: id } } })
  const rows = await Effect.runPromise(program.pipe(Effect.provide(signedIn)))
  assert.deepEqual(rows, [{ full_name: id + '/service', private: true }])
}
const signedOut = testHost({ caller: { kind: 'ui' } })
const failure = await Effect.runPromise(program.pipe(Effect.provide(signedOut), Effect.flip))
assert.match(failure.message, /Sign in/)
```

Initialize `--example repository-browser`, save the check as `checks/caller.ts`, and run `npm run check`, then `npx tsx checks/caller.ts`. Use the same technique for an empty listing, invalid upstream data, or a rejected credential. Only the live integration check can establish which account the connected service accepts.

| Entry point | Evidence to collect |
|---|---|
| UI | Preview a narrow and wide window and both themes. Execute the primary action. Check the empty, failed, and populated states. |
| Agent operation | On the active app, discover the operation and inspect its input. Call it through the agent endpoint. Check the returned data and a refused or invalid input. |
| Connected service | Check a small authorized read. Repeat with a different caller or a missing link. Use a disposable account or fixture for writes. |
| Workflow or schedule | Start a run through its real trigger. Inspect the steps. In disposable storage, restart during a wait and verify that completed work stays complete. |
| Published app | Check the published address, role, and account bindings. The published copy has its own data. Check export limits before promising a portable integration. |

A test Layer exercises the app's code. The host enforces read-only SQL, permissions, access grants, and durable replay. Verify those behaviors against a disposable host or active test app. Record which checks ran and which still need live access.
