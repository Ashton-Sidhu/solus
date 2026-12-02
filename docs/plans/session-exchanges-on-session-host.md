# Sessions on another host: parity, and one path for every host

Status: built (December 2026). §9 lists what stays different, each with its reason.

## 1. Goal

A sender (a session, or an outside app) sends work to a session with
`start_sessions` and `send_session`. **Where that session runs is a fact
about the session. It is not a second mode of the feature.** A session on
another host must behave as a session on this host does:

- **For the agent.** The same tools, the same options, and the same results.
- **For the person.** The same card: its state, its answers, its plan
  decisions, Stop, and Open. The same place in the session list: a session
  that another session started sits under that session, on every host.
- **In a failure.** A restart or a lost connection must not lose a result or
  leave a card that shows work which has ended.

Three differences are permitted, because they are facts and not gaps:

1. A path names a folder on the session's host. The sender's host cannot read
   it.
2. The Git state of a checkout is that of the session's host.
3. The session's host can be offline. The card shows that it cannot be
   reached.

Solus has no users. No compatibility layer is necessary.

## 2. Vocabulary

- **Sender**: the session or outside app that sends work.
- **Sender host**: the host that runs the sender.
- **Session host**: the host that runs the session that receives the work.
  It can be the same host as the sender host.
- **Exchange**: one message to a session and its answer (existing term,
  `exchange.ts`).
- **Exchange update**: the full state of one exchange, sent from the session
  host to the sender host.

## 3. Parity

"Before" is the state that this plan found. "Test" means a test proved the
row then; "Code" means it was found by code reading. Each row is the same on
both kinds of host now, unless the last column says otherwise. The proof now
is `tests/unit/session-exchange-parity.test.ts`, which runs each scenario two
times: with the session on the sender's host, and on another host.

### Start

| Capability | Another host, before | Now |
| --- | --- | --- |
| Prompt, provider, model, effort, title, permission mode, files, codebase, organization | Same (Test) | Same |
| The card opens after the start, and names the session's folder | Never: no `attached` update (Code, seen in the app) | Same |
| The parent's report lists a session that its child started | Missing (Code) | Same |
| The session sits under the session that started it | A top-level row of its own on the host that runs it (seen in the app) | Same |
| `isolation: worktree` with no branch named | Refused: the caller had to give `cwd` and `worktree_base_branch` (Code) | The session host plans it; `cwd` is still necessary (§9) |
| A different model when the provider has no usage left | Not done (Code) | Not done (§9) |

### Send

| Capability | Another host, before | Now |
| --- | --- | --- |
| Prompt, delivery, files | Same (Test) | Same |
| Another provider, model, or effort for the message | Refused (Code) | Same, checked against that host's catalog |
| `release_rate_limit` | Refused (Code) | Same |

### What the card shows

| Capability | Another host, before | Now |
| --- | --- | --- |
| Running, reply, outputs, a question, a permission, a plan | Same (Test) | Same |
| Queued, rate limited, background work ended | Not shown: 5 of 9 hooks (Code) | Same |
| A session that has started sessions of its own | Reported its first turn as the result (Code) | Stays open until the turn that answers |
| What a session below it asks a person | Not shown on the sender's row (Code) | Same |
| The task and the pull request in the report | Missing (Code) | Same: the session host writes the report |
| A turn that ends while the connection is down | Never settled (Code) | Settles when the connection is back |

### What the person does on the card

| Capability | Another host, before | Now |
| --- | --- | --- |
| Open, open in split, Stop | Same, with a connection from the client to the session host | Same (§9) |
| Answer a question or a permission | Failed: the answer went to the sender host (Code) | Same |
| Approve a plan, or ask for changes | Failed, for the same reason (Code) | Same |

### Agent tools

| Tool | Another host, before | Now |
| --- | --- | --- |
| `stop_session`, `read_session_exchange` | Same | Same |
| `pending_request` | This host only (Code) | Same |
| `read_session` | No task and no pending input (Code) | Not changed (§9) |
| `queue_session`, `fork_session` | This host only (Code) | This host only (§9) |

### Failures

| Case | Another host, before | Now |
| --- | --- | --- |
| The sender host restarts | The result was lost (Code) | The session host is read again, and the result arrives |
| The session host restarts | Not examined | Its turn ends as interrupted, and the sender hears it |
| The session host does not hold the exchange | Not examined | The exchange ends, and the report says why |

## 4. Causes

All the gaps come from five causes. Each cause is a job that one host does
and that only the other host can do correctly: A to D are jobs of the sender
host that belong to the session host, and E is the reverse.

- **A. The sender host builds the state of the run again from raw session
  events.** `followRemoteRun` translates 5 of the 9 facts that a local run
  gives directly, and it misses events while the connection is down.
- **B. A command about the child goes to the sender host's runtime.** The
  answers, the plan decision, the rate-limit release, the model choice,
  `pending_request`, and `queue_session` look for the session on the wrong
  host.
- **C. The sender host has the only record of the exchange.** Its restart
  rule assumes that the child stopped with it. That is true only for a child
  on the same host.
- **D. The sender host plans the workspace from its own disk.** It cannot
  read the other host's Git, so it refuses the defaults.
- **E. The parent link does not cross hosts.** A host works out a child's
  root and depth from the parent's row in its own index. The session host has
  no row for a parent on another host, so a rule made the child a root there
  ("a session that another host started has its parent there, so it stays a
  root here"). Every client lists a record with no parent as a row of its own.

`SessionOrchestrator` holds both sides in one class and chooses with
`if (target)`, so each new feature must be written two times. It has 1,167
lines; the project rules say that a file over 1,000 lines must be split.

## 5. Decisions

1. **The session host owns where each exchange stands** (causes A and C).
   `SessionExchanges` (the session role) takes the facts about a run from
   the control plane with direct calls: they are always local to it. It
   writes the state, the request that waits for a person, the reply, and the
   outputs. One copy of this code exists, and it runs on every host.
2. **The sender host owns the sender's side.** `SessionOrchestrator` (the
   sender role) has the card in the sender's transcript, the waits of the
   sender's tool calls, the notices, the report into the sender's queue, and
   the rule that a stopped parent stops its children. It keeps a copy of the
   child's session tree, to read while the session host is offline; the
   session host owns the tree (decision 14).
3. **The sender reacts to the record, in one place.** The session role never
   shows a card, sends a notice, or delivers a report: it has no way to. It
   writes the exchange and says that it changed. `SessionOrchestrator.adopt`
   compares the record with what the sender was last told, and tells the
   difference. This is the only path from a change to a sender, for both
   kinds of host. It reads the state, never the event, so a change that it
   was not told about one at a time is not lost.
4. **One record on one host, two on two.** On the sender's host both roles
   hold the same record. On two hosts, the session host has its record under
   the key of a sender on another host (`remote:<its key there>`), and the
   sender host's record takes each update (`mirror`) before `adopt` runs.
5. **One port to the session host.** The sender role calls `SessionHost`
   (`session-orders.ts`) to start, prompt, stop, release a rate limit, and
   decide a plan. `SessionExchanges` is the port for this host;
   `RemoteSessionHost` is the port for another host, over its API. The sender
   role does not branch on which it has.
6. **The boundary carries exchanges, not provider events.** The session host
   sends `exchange.updated` to the client that the sender's host connects
   with, and to no other client. `followRemoteRun` and its `RunHooks` are
   deleted.
7. **An update carries the full state, not a change.** After a restart or a
   reconnect, the sender host reads its open exchanges again
   (`readSessionExchanges`). One that the session host does not hold ends
   with a report that says so.
8. **Each command about a session goes to the session host** (cause B): an
   answer, a plan decision, a stop, a rate-limit release, and a model choice.
   The card answers through the sender host, which sends the answer on, so
   the client needs no route to the session host for it.
9. **A plan decision is taken in two parts.** The session host answers a plan
   that holds its turn open, and records the decision. When the plan's turn
   has ended, it returns the message that carries the decision, and the
   sender sends that message as its own: its card and report follow it as
   any other.
10. **The session host plans the workspace** (cause D). For another host the
    request says `isolation: 'worktree'`, and that host reads its own
    checkout (`planIsolatedWorkspace`). For this host, the tool calls the
    same function before the start, so a wrong folder is refused at once.
11. **Session events stay for clients.** `watchSession` still gives a
    transcript to clients. Orchestration does not use it.
12. **Admission does not change.** The session host admits each call with
    the caller's principal. A call on this host carries the sender's actor.
13. **No compatibility layer.** Every host updates together.
14. **Where a session sits is a fact of the session** (cause E). The host of
    the parent works out the place (`childColumnsFor`: the parent, the root,
    the depth), because only it has the parent's row. The start carries the
    place, for a delegated child and an independent one, to a session host on
    any host, and the session host writes it as given. No host works out a
    place for a parent that it does not have. A place for a parent on another
    host is not a `delegation` there: a delegation makes the session host check
    the parent's organization and admission, and the parent is not there; the
    exchange carries the report. A parent link from another host can name a
    session on another host only, so a caller cannot put its session in the
    tree of a session of the session host.

    Decided with the product owner (December 2026): on its own host, a child
    of a session on another host is no longer a top-level row. It sits under
    its parent. While the parent's host is offline, search still finds it.

## 6. Contract

In `packages/contracts/src/rpc.ts`, `host-api.ts`, `types.ts`, and
`session-exchange.ts`:

| Call or topic | Use |
| --- | --- |
| `createHeadlessSession` with `exchange: { exchangeId, sender, place }` | Start a session as a message of a sender on another host. With `place` (root and depth), the session sits under the sender. With `isolation: 'worktree'`, this host plans the checkout. |
| `promptHeadlessSession` with `sender`, and `permissionMode`, `model`, `releaseRateLimit` | A later message. Its `promptId` is the id of the exchange. |
| `readSessionExchanges(sessionId, exchangeIds)` | The state of each exchange, after a restart or a reconnect. The caller hears each later change. |
| `answerSessionRequest(sessionId, questionId, answer)` | A person's answer to a question or a permission of a session of this host. |
| `decidePendingPlan(sessionId, decision, comment)` | A decision on the plan a session holds; returns the message to send when the plan's turn has ended. |
| `releaseSessionRateLimit(sessionId)` | Release a rate-limit hold with no message. |
| `stopSession(sessionId)` | Not changed. |
| Topic `exchange.updated`, payload `ExchangeUpdate` | The full state of one exchange, to the client of the sender's host. |

`createHeadlessSession` and `promptHeadlessSession` without those fields are
the calls that a client makes, as before.

## 7. What moved where

| Before | After |
| --- | --- |
| `SessionOrchestrator` (both sides in one class, 1,167 lines) | `SessionExchanges` (`session-exchanges.ts`, the session role) and `SessionOrchestrator` (the sender role) |
| A card update, a notice, a wait, or a report sent from each hook | `SessionOrchestrator.adopt`, from the record |
| `spawn` local branch and `startRemote()` | `host.start(...)` on the `SessionHost` port |
| `promptHere()` and `promptThere()` | `host.prompt(...)` |
| `followRemoteRun`, `RunHooks`, `remoteFollows`, `remote-runs.ts` | Deleted. `RemoteSessionHost` (`remote-session-host.ts`) gives each update to `mirror` |
| `RemoteTarget` and `remoteTarget()` | Deleted: a `RemoteHost` is enough, and the port names the session that starts the work |
| `respondQuestion` / `respondPermission` for a child on another host | Sent on with `answerSessionRequest` |
| `decidePlan` in the orchestrator | `SessionExchanges.decidePlan` on the session host; the sender sends the follow-up |
| `localWorkspace` in `start-sessions-tool.ts` | `planIsolatedWorkspace` (`execution/sessions/isolated-workspace.ts`), run on the session host |
| The restart rule in `recover-exchanges.ts` | It leaves an exchange to another host open; `resumeRemote` connects to that host again |
| The control plane's hooks on `orchestration` | On `orchestration.received` for a fact about a run |
| `copyRemoteSessionTree` | Kept: the sender's copy, to read while the session host is offline. It copies the parent link that the session host records, and sets none of its own |
| The "stays a root here" rule in `delegationRowValues` (`session-indexer.ts`) | Deleted. `childRowValues` writes the place that the start carries; the run request has `place` beside `delegation` |

## 8. Tests

- `tests/unit/session-exchange-parity.test.ts`: each scenario two times (the
  session on the sender's host, and on another host), then the cases of a
  host that is not there: a connection that came back, an exchange the other
  host does not hold, and a restart of each host.
- `tests/unit/organization-vm-records.test.ts`: the real handlers of the
  session host with the real session role: the run carries the exchange, the
  update goes to the calling client only, a refused start ends the exchange,
  and a read after a reconnect moves the updates to the new client. The run
  carries the place under the sender, and a place under a session of this
  host is refused.
- `tests/unit/session-identity.test.ts`: a session whose parent is on
  another host is recorded under that parent, with no delegation.
- `tests/unit/session-remote-messages.test.ts`: what goes to the other host
  with a start and a message: files, the codebase record, the organization,
  the exchange and its sender.
- The existing orchestration tests did not change in what they assert. They
  run on the split classes.

## 9. What stays different, and why

1. **`fork_session` and `queue_session` work on this host only.** A fork and
   its merge read the Git state of one host. The queue calls take a client's
   context (`sessionQueue(ctx)`), and no session on another host has one here.
2. **`read_session` of a session on another host gives no task and no
   pending input.** The pending question is on the card and in
   `pending_request`.
3. **The card reads its live status from the session host.** The elapsed
   time, the activity line, Open, and Stop need a connection from the client
   to that host. The state of the exchange, the answers, and the plan
   decision go through the sender host.
4. **An isolated session on another host needs `cwd`.** No folder on that
   host is the folder of the caller.
5. **No fallback model on another host.** This host knows only its own usage.
6. **A stop from an agent names no agent on the other host.** That host
   records the stop for the person of the connection.
7. **A release of a rate limit and an answer on another host act for the
   person of the connection.** On this host they act for the person that the
   sender session works for. They are the same person, by another path.
8. **A child of a session on another host has no row of its own while the
   parent's host is offline.** It sits under its parent (decision 14), so a
   client that cannot reach the parent's host finds it by search.

## 10. Open questions

1. **Missing docs.** Code comments name `docs/plans/cross-host-sessions.md`
   and `docs/session-orchestration.md`. Neither file exists. The two comments
   about exchanges name this plan now; the others name sections about
   pairing, which this plan does not have.
2. **`session-orchestrator.ts` has about 900 lines.** It is under the limit
   of 1,000 and over the review line of 600. The delivery of reports
   (`deliverReport`, the batch rules, `standingOf`) is the next part to move
   out.
