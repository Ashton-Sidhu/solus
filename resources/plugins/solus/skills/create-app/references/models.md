# Models

An app asks a model for an answer with `host.models`. The user chooses the model on the app's Manage page; the code names a **model setting**, never a model id. Each call is a record on the host: the UI watches it while it runs, and the Manage page lists it in the Activity log beside the operation calls.

```ts
config: {
  analyst: { type: 'model', label: 'Analyst', description: 'Finds waste in the CI pipeline.' },
},
```

Leave `default` out: an empty setting is the model Solus writes with. The user picks another one under Config.

## Start a call, and show it in the UI

A mutation starts a call and gives its id to the UI at once. Keep the id in the app's data, so a reload finds the call again.

The [incident inbox analyze operation](../examples/incident-inbox/index.ts) declares an input, output, and approval setting. It obtains the file with `yield* Effect.tryPromise(() => host.files.get(fileId))`. It checks the size before loading the text, then uses `yield* Effect.tryPromise(() => host.models.start('analyst', request))`. The output schema exposes the call ID.

```tsx
import { useModelCall } from '@solus/app'

export function ModelProgress({ callId }: { callId: string }) {
  const { call, error, cancel } = useModelCall(callId)
  if (error || call?.error) return <p role="alert">{error ?? call?.error}</p>
  if (!call) return <p role="status">Loading analysis…</p>
  return <section aria-label="Analysis">
    <p role="status">{call.status}</p>
    <p>{call.text}</p>
    {(call.status === 'queued' || call.status === 'running') && <button onClick={cancel}>Cancel</button>}
  </section>
}
```

`models.watch(id, onChange)` is the same without React. Show each state: queued, the text as it grows, each operation it calls, the result, the error, and a Cancel button while it runs.

## Wait for the result in a workflow

A workflow step waits for the call. The step keeps the result, so a run that starts again does not pay for the call twice.

```ts
const { step } = yield* Workflow
const findings = yield* Effect.tryPromise(() => step.model('analyze', 'analyst', { prompt, input: { pipeline }, output: Findings }))
yield* Effect.tryPromise(() => step.runMutation('save', 'saveFindings', findings))
```

## What to know

- The model may call only the operations in `tools`. It has no files, no shell, and no integrations. Give it a query that reads what it needs, rather than a large `input`.
- A query cannot start or cancel a call; it can `host.models.get(id)` and `host.models.list()`.
- Two calls of an app run at once; the others wait in order. A call takes at most `timeoutSeconds` (300 by default, 900 at most).
- A call that is running when the host stops fails with "The host stopped during this call". Start it again from the UI, or let the workflow step retry.
- A setting whose model the host cannot run fails the call with a message that says so. Show that message: the user fixes it under Config.
- A model call costs money. Start one when the user asks or when the data changed, not on each load of the UI.
