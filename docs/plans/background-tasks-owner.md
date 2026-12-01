# One owner for the background tasks of a session

Status: implemented on 2026-12-01. The behavior is described in
`docs/background-work.md`.

The background row of a session ("Running in the background", with its Stop)
sometimes stays after its work ended. Its Stop then finds nothing. This plan
moves the background tasks of a session out of its run record into one owner,
which is also the one sender of `background_work`. Replacing or deleting a run
record then cannot lose a task, and no code path has to remember to tell the
clients that the work ended.

## The problem

A client shows the row from two events: `background_work: true` and
`background_work: false`. It never checks again. The host keeps the tasks in
five fields of the run record (`BackendSession`): `backgroundTaskIds`,
`backgroundTasks`, `lineageTaskIds`, `awaitableTaskIds`, and
`awaitedTaskIds`.

About six places replace or delete that record: the run launcher, the start of
a provider session, a provider handoff, compaction, the rate-limit park, and
the status cleanup. About seven places send `background_work` by hand. When a
record loses its tasks, the end of a task finds no task, `removeBackgroundTask`
answers false, and no `background_work: false` goes out. The row stays until
the client reloads.

Each fix so far repaired one place:

| Commit | Place |
| --- | --- |
| `f55af6d3a` | stale background commands |
| `9a8e37cb1` | Codex terminals missing on Stop |
| `ed21724a0` | background work across a provider handoff |
| uncommitted (2026-12-01) | a Codex run for the next prompt replaced the record (`run-launcher.ts`) |

On 2026-12-01 Stop also learned to repair a stale row: with nothing running, it
sends `background_work: false` and answers true. That stays. It is the way out
when a provider never reports the end of a task.

## Vocabulary

- **background task** — work that an agent started and that runs after its
  turn: a shell or Monitor (Claude), a command or a detached child (Codex), a
  sub-agent. It has a task id, the provider thread that owns it, and that
  thread's backend.
- **task list** — the background tasks of one Solus session, across its runs
  and provider threads.
- **background work** — the task list is not empty. This is the fact that
  `background_work` sends.
- **settle** — a task leaves the task list. The **reporter** of a settle is the
  provider when the provider sent `background_task_settled`, and the host when
  the provider will not report (its process exited, its thread was released,
  Stop found the task missing).

## Decisions

1. **The task list belongs to the Solus session, not to a run record.** It is
   keyed by session id and lives until its last task settles. A run record can
   be replaced or deleted at any time without effect on it.
2. **Each task carries its thread id and backend.** A question about one
   provider thread (Stop, "is this query still open", a handoff) filters by
   thread. The tasks of an old provider thread after a handoff are in the same
   list.
3. **The owner is the one sender of `background_work`.** It sends `true` when
   the list goes from empty to not empty and `false` when it goes back to empty.
   No other code sends `background_work`.
4. **One way out of the list: `settle`.** When the host is the reporter, the
   owner also sends `background_task_settled` with the status, because no
   provider event will reach the clients. When the provider is the reporter,
   its own event goes to the clients as now.
5. **The task list is the one answer for the row.** `backend.hasBackgroundTasks`
   stays, but only as the provider's view: Stop and reset still ask it when the
   list is empty. Codex announces a command as a task when its turn ends and a
   detached child when the root turn ends (`codex-native-children.ts`
   `detach`), and `hasBackgroundTasks` counts exactly those, so the two agree.
6. **No change to the RPC contract or the clients.** Desktop, web, and mobile
   already read `background_work`, `background_task_started`,
   `background_task_settled`, and `RuntimeSessionInfo.backgroundTasks`.

## The interface

In `packages/server/src/execution/sessions/background-work.ts`:

```ts
export interface TrackedTask {
  taskId: string
  threadId: string
  backendId: AgentId
  kind?: BackgroundTaskKind
  description?: string
  /** The tool call that a Stop on its card names, for a sub-agent or a workflow. */
  lineageToolUseId?: string
  /** Holds the session only while the agent waits on it (a shell, a Monitor, a Codex command). */
  awaitable: boolean
  /** The agent waits on it (`background_wait`). */
  awaited: boolean
}

/** The background tasks of each Solus session, across its runs and provider
 *  threads. The one sender of `background_work`. */
export class BackgroundTasks {
  constructor(publish: (sessionId: string, event: NormalizedEvent) => void)

  start(sessionId: string, task: Omit<TrackedTask, 'awaited'>): void
  /** False when the task was not in the list. */
  settle(sessionId: string, taskId: string, status: BackgroundTaskStatus, reporter: 'provider' | 'host'): boolean
  markAwaited(sessionId: string, threadId: string | null, taskIds: readonly string[], waiting: boolean, backend?: CommandWaitBackend): AwaitedTasksResult

  /** The row shows. */
  isRunning(sessionId: string): boolean
  /** The thread's work holds the session in 'background': a task that is not awaitable, or one the agent waits on. */
  holds(sessionId: string, threadId: string | null | undefined): boolean
  /** Every task, with its thread and backend: what Stop groups by thread. */
  tasksOf(sessionId: string): TrackedTask[]
  ofThread(sessionId: string, threadId: string | null | undefined): string[]
  /** The snapshot a joining client gets. */
  list(sessionId: string): BackgroundTask[]
  taskForTool(sessionId: string, toolUseId: string): TrackedTask | undefined
}
```

`SessionRuntime` creates one `BackgroundTasks` with `rt.publish` and exposes
it as `rt.backgroundTasks`.

A thread that ends with tasks in the list is a loop:

```ts
for (const taskId of rt.backgroundTasks.ofThread(sessionId, threadId)) {
  rt.backgroundTasks.settle(sessionId, taskId, 'killed', 'host')
}
```

The list empties once, so `background_work: false` goes out once.

## What changes

| Now | After |
| --- | --- |
| Five task fields on `BackendSession` (`contracts/src/types.ts`) | Removed |
| `trackBackgroundTask`, `removeBackgroundTask` (`provider-events.ts`) | `start`, `settle` |
| `background_work` sent at about seven places (`provider-events.ts`) | Sent by the owner only |
| `backgroundWorkHolds(session)` | `holds(sessionId, threadId)` |
| `hasOpenBackgroundQuery(session)` | `hasOpenBackgroundQuery(session, tasks)`: `background`, or a task of the record's thread |
| `markAwaitedTasks(session, …)` | `markAwaited(sessionId, threadId, …)` |
| `handoffs.hasBackgroundWork` and `backgroundSnapshot` (`session-watchers.ts`) | `isRunning`, `list`, plus the backend's view where it is asked now |
| `stopBackgroundTasks` and `stopSessionSubagent` read tasks of each record | Group `ofThread` by thread, then ask that thread's backend |
| `forgetBackgroundTask` | `settle(…, 'host')` |
| Claude exit clears the record's tasks (`provider-events.ts` exit handler) | Loop over `ofThread` with `settle(…, 'killed', 'host')` |
| `releasePreviousWork` sends `killed` for each task by hand | The same loop |
| The copy of tasks in `run-launcher.ts` (added 2026-12-01) | Removed |

`previousWork` stays, smaller. It keeps only the old provider thread's record
after a handoff, so the host can stop that thread and keep its events apart
from the new turn. It no longer holds tasks. The host releases it when the old
thread has no task in the list and its backend says that it does not run.

`claude-agent.ts` keeps its own set of tasks for the life of one SDK query.
That set decides when the query may exit. It is a different fact and does not
change.

## Order of work

1. Add `BackgroundTasks` with unit tests of its own: the transitions send
   `background_work` once each way; `settle` by the host sends
   `background_task_settled`; `settle` of an unknown task changes nothing and
   sends nothing; `holds` follows `awaitable` and `markAwaited`.
2. Make `provider-events.ts` write through it: `start`, `settle`, the exit
   handler, `releasePreviousWork`, `forgetBackgroundTask`. Remove every
   hand-sent `background_work`.
3. Move the readers: `session-runtime.ts` (Stop, reset, `stopSessionSubagent`),
   `session-watchers.ts` (snapshot and the running-status override),
   `provider-handoffs.ts`, `background-work.ts`, the `background_wait` tool.
4. Remove the five fields from `BackendSession` and the copy in
   `run-launcher.ts`. The compiler finds every reader left.
5. Update `docs/background-work.md` (the code names it, but it does not exist
   yet): what a background task is, the task list, and who sends each event.

## Tests

These encode behavior that stays and must pass without change, other than the
places that set the fields directly:

- `tests/unit/session-runtime-background-status.test.ts` (32 tests), including
  "a command that outlives the next prompt stays stoppable, and its end reaches
  the clients" and "Stop with nothing running tells the clients that no work
  runs, and succeeds".
- `tests/unit/session-runtime-mcp-task-hold.test.ts`
- `tests/unit/provider-events-background-outcome.test.ts`
- `tests/unit/codex-background-command-wake.test.ts`
- `tests/unit/claude-steering.test.ts`
- `tests/unit/session-orchestrator.test.ts`

New tests:

- Replace the run record with a fresh object while a task runs, then settle the
  task: the clients get `background_work: false`. This test fails before step 2
  without the 2026-12-01 copy, so it guards the whole class, not one place.
- A handoff with a task on the old thread: a prompt to the new provider does not
  steer into the old query (`hasOpenBackgroundQuery` filters by thread).

Run them with `bun scripts/test-unit.ts <files>`, because some files mock
`node:sqlite` through the runner. Typecheck with
`bunx tsc --noEmit -p packages/server/tsconfig.json`.

## Risks

- **Order in `provider-events.ts`.** The turn settlement, the `background`
  status, and the deletion of the record depend on the task count at that
  moment. Each reader must ask the owner at the same point where it reads the
  field now. Step 2 moves one call at a time.
- **A thread end now announces each killed task.** The Claude exit handler
  sends only `background_work: false` today, and no `background_task_settled`.
  After this change each task card also stops. That is more correct, but it
  changes what the clients show. Check the sub-agent card on desktop and
  mobile.
- **Uncommitted work.** `provider-events.ts`, `run-launcher.ts`, and
  `session-runtime.ts` have uncommitted changes from other work in this
  checkout. Do this change in its own worktree after those changes are
  committed.

## Out of scope

- MCP tasks and resource watches. They already have their own owners
  (`docs/plans/mcp-first-class.md` §12) and their own rows.
- A periodic check of the backends. With one owner the list stays correct
  without polling, and Stop repairs what a provider never reports.
