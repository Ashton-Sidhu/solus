# Background work

An agent can start work that runs after its turn ends: a shell or a Monitor
(Claude), a command or a child agent (Codex), a sub-agent. Solus calls each one
a **background task**. While a session has a background task, the clients show
the background row ("Running in the background") with a Stop button.

## Who owns the tasks

`BackgroundTasks` in `packages/server/src/execution/sessions/background-work.ts`
keeps the **task list** of each Solus session. It is on `SessionRuntime` as
`backgroundTasks`. The plan is `docs/plans/background-tasks-owner.md`.

- The list belongs to the Solus session, not to a run record. A run record can
  be replaced or deleted while a task runs, and the task stays in the list.
- Each task records the provider thread and the backend that own it. After a
  provider handoff, the tasks of the old provider stay in the same list. A
  question about one query (is it still open, does it hold the session) looks
  only at the tasks of that thread.
- A task leaves the list only through `settle`. The caller says who reported the
  end: the provider (it sent `background_task_settled`) or the host (the
  provider will not report it: its process exited, its thread was released, or
  Stop found the task missing). When the host reports, the owner also sends
  `background_task_settled` to the clients.

## What the clients get

| Event | Sender | When |
| --- | --- | --- |
| `background_work: true` | the owner only | the list of a session gets its first task |
| `background_work: false` | the owner only, and Stop (below) | the last task of a session settles |
| `background_task_started` | the provider | a task starts |
| `background_task_action` | the owner | a task starts or stops waiting on the user |
| `background_task_settled` | the provider, or the owner when the host reports | a task ends |

A client that joins gets `backgroundWorkRunning` and `backgroundTasks` in its
`RuntimeSessionInfo`.

## Which work holds the session

A finished turn whose work holds the session settles into `background`, and the
session waits for that work. Work that does not hold lets the turn complete and
notify, and the row stays while the work runs.

- A sub-agent holds.
- A Claude shell or Monitor holds only while the agent waits on it: the agent
  marks it with `background_wait`. It is as often a dev server or its watchdog
  as a wait.
- A Codex command holds by default. `background_wait` with `waiting: false`
  lets it run without holding.

## A wait that needs the user

Some work ends only after the user acts outside the session, such as a CLI
sign-in that waits for them to open a link. A Claude agent marks such a wait
with `background_wait` and `needs_user_action: true`. Other providers refuse the
flag and mark nothing.

- The task still holds, and the agent still wakes when the task ends.
- The session gets the wait fact `needsUserAction` in `session.statusChanged`
  and in its `SessionExecution`. The clients show **Needs you**. A question
  still shows **Input**. Requests for an answer or approval take priority.
- Each marked task shows **Waiting on you** and its description. The task
  list in `RuntimeSessionInfo` includes the same flag after a reconnect.
  Other tasks have a separate row. One **Stop** control stops all background
  work. On mobile, tap a row to see the full list with marked tasks first.
- The host sets the attention entry `question` ("Action needed: …"), so the
  normal alerts go out. An open permission or plan request comes first.
- A sender of an open exchange to the session gets `delegatedRequest:
  'action'`, also across hosts.
- Each mark replaces the last one. `waiting: false`, a mark without the flag,
  or the end of the task clears it. Marks live only in host memory, so a host
  restart clears them too.

## Stop

The row's Stop calls `stopBackgroundTasks`. It asks the backend of each thread
to stop that thread's tasks, and the provider then reports their end. A task
that the backend reports missing, or cannot stop, is settled by the host.

When nothing runs, Stop sends `background_work: false` again and answers true.
A client that missed the end of the work then removes its row. Stop answers
false only when work still runs after it.
