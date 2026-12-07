# Continue on another host

Status: built, 2026-11-30. Revision 2, after the maintainer's review. The four
branches of §9 step 2 are merged on `solus/continue-sessions-across-hosts-3` (last branch merge
`f0d79b2d5`); see "Integration notes" for what the merge changed and what is not
verified yet.

Related: `docs/plans/run-on-codebases.md`, `docs/plans/running-turn-open.md`,
`docs/plans/antigravity-provider.md`, `docs/plans/session-storage.md`,
`docs/user/saving-sessions.md`. The portable sessions plans that the code cites
were deleted in `9c9b9b632`; read them with
`git show 9c9b9b632^:docs/plans/portable-sessions.md`. T3 Code reference: PRs
#44773, #44774, #44775 (nightly `v0.1.14-nightly.20261130.5479`).

Solus has no users yet. This plan changes formats and removes compatibility paths
where that gives a simpler system. It keeps no reader for an older format.

## 1. Problem

A started session can run its next turn on another host. Today:

1. Only desktop and web can do it, with the Run on picker under the conversation.
   Mobile lost its control on 2026-11-22 (`5ec98eae1`).
2. The person must wait for the turn to end. An agent cannot ask for it.
3. The host does not pull by itself. Only a client that knows that another host is
   ahead sends `knownHead`. Other senders make the histories split.
4. A prompt held during a sync is in memory only. A failed sync or a restart loses
   it. The failed sync card has no Retry.
5. Only the state at the end of the last turn travels. Edits made after it stay on
   the source host.
6. The target host must dial the source host. Hosts that reach each other in one
   direction only cannot continue.
7. Only the working repository travels. The other members of a codebase stay.
8. Antigravity sessions cannot continue at all.

## 2. Vocabulary

| Term | Meaning |
|---|---|
| **continue on another host** | The action. The person picks a host, and the session's next turn runs there. |
| **continuation** | One accepted change of the run host, with its state. It belongs to the session on the **source host**. |
| **source host** | The run host before the continuation. |
| **target host** | The host the person picked. |
| **checkpoint** | A commit in the session repository with the live code state of the session and no turn. |
| **newer copy** | A host's note that another host has a newer copy of a session. |
| **sync setup** | The setup step of a turn that makes its host current before the provider starts. |

Do not say "move", "migrate", or "handoff". **Handoff** already means a provider
switch in Solus (`agents/session-handoff.ts`). The session keeps its id on every host.

## 3. Decisions

### Entry points

1. **Desktop and web.** The Run on picker under a started conversation goes away.
   A host icon in the session action bar, then the command palette, then the
   session context menu open one **Continue on another host** dialog. A draft keeps
   Run on in the composer, because its first send needs a host.
2. **Mobile.** The thread header, the long-press menu, and the command palette open
   a host sheet. It is a port of the T3 sheet and card (#44775), on the Solus RPCs.
3. **Agents.** `continue_on_host` takes an optional `host`: a name, a label, or
   words such as "my Windows host". The host matches it to the targets by label,
   name, and operating system. With one match, the card opens with that host
   chosen, and one click continues. With more than one, the card lists them. With
   none, the tool answers with the targets and shows no card. The card stays,
   because a prompt or a file that the agent reads can name a host too: moving
   the code to another machine needs the person's click.

### How a continuation runs

4. **The source host runs it.** The client only asks. The source host takes a
   checkpoint, sends the session to the target, follows the target's sync to its
   end, and records the result. It completes with no client connected, and every
   client reads one state.
5. **Whoever dials, transfers.** A transfer needs one connection in either
   direction. The source host dials the target and **pushes** the session
   repository to it. A host that is behind dials the newer host and **pulls**, as
   now. So a continuation needs only the source to reach the target, and the
   target list shows only hosts the source reaches.
6. **Accepted mid-turn, it waits.** While a turn runs, or the session is in
   `background`, the continuation is `pending`. It starts when the session is
   idle. A prompt sent after the person accepted cancels it: new instructions win.
   A notice above the composer says "Continues on <host> after this turn."
   with **Keep here**.
7. **The agent can name the next step.** With `nextPrompt`, the source host sends
   it to the target as a prompt after the transfer, for the person who accepted.
8. **Durable state.** The continuation is a row in the host database. After a
   restart, a `pending` row whose session is idle starts, and a `continuing` row
   starts again. Each step is idempotent: a target that is current answers
   `current`.
9. **Failure releases the session.** It stays on the source host, unchanged. A
   notice shows the reason with **Try again** and **Dismiss**.

### What travels

10. **The live code state travels.** Before a transfer, the source host takes a
    checkpoint of each repository of the session: the whole worktree, untracked
    files included, ignored files left out, as a turn snapshot does now. A tree
    that has not changed since the last commit gives no checkpoint. The target
    restores the checkpoint tree, not the last turn's end. The checkpoint also
    keeps the staged tree (the index) of each repository as `indexTreeSha`, and
    its bundle carries that tree. A change to the index alone gives a new
    checkpoint. The target sets the staged and the working version of each file
    apart: a partly staged file, a staged addition or deletion, and a change
    that is only in the index arrive as they were. A checkpoint without
    `indexTreeSha` (from an older host) restores as before: the index is the
    branch tip and each change is unstaged. For a session in its
    own worktree, the whole worktree travels. For a session in a shared checkout
    (the project's own folder, `ownsWorktree: false`), only the session's own
    changed paths travel: the other changes in that checkout are the person's
    and stay on the source host. This rule applies to the staged tree too. The host picker then shows a muted line (a
    subtext, not a callout) under its rows, "{n} other changed files stay here." ("1 other changed file stays
    here."), from `stayingChangedFiles` in the answer of
    `sessionContinuationTargets`: the changed and untracked files of each such
    repository that are not the session's own changed paths. The agent's card
    shows no note.
11. **The code state of a session is a set of repositories.** The manifest names
    each repository of the session: the working repository and each member of
    its codebase that the session uses, with its name, `repositoryKey`, base,
    snapshots, head, and code bundle. The archive writer captures each of them at
    turn end and at a checkpoint. The target restores each one. A member that the
    target does not have is cloned from its remote first, as a Run on send does
    (`DispatchCodebaseCopy`). A member with no remote travels as a bundle with its
    whole history, up to the bundle limit. The manifest goes to
    `schemaVersion: 3`. Version 1 and 2 readers are removed.
12. **Antigravity resumes natively when it can.** The ACP backend exports agy's own
    session as thread files: `antigravity-acp/conversations/<id>.db` and
    `brain/<id>/`, read with a consistent SQLite copy while no connection holds
    the session. The target writes them into its profile and calls
    `session/resume`. If agy refuses them, the thread continues by handoff from
    Solus's history (`continueSession`), and the conversation says so. Phase 0
    proves which path agy takes, with one real run (§9).

### The prompt on a host that is behind

13. **The sync is setup of the turn that needs it.** A prompt to a host that is
    behind enters admission and the queue as any prompt does. Its run gets a
    `sync` setup step before the provider starts, as a Run on clone gets its
    `repository` step. So the prompt has a restart receipt, the step is on the
    setup card, Stop ends it, and a failure leaves a failed turn with **Retry**.
    `queuePromptAfterSessionSync` and the in-memory `SessionSync.running` map are
    removed. `sessionPrepare` stays only to warm a host before a prompt.
14. **The host pulls by itself.** A host that served or pushed a transfer keeps a
    newer copy note that names the host that took it. Its admission treats a
    prompt as behind when the note is set, with or without `knownHead`, and the
    turn's sync setup pulls from that host. A host clears its note when it is
    current.

### Clean-up that this plan allows

15. With no users, remove the older-host fallbacks on the paths that this plan
    changes: the chunked RPC fallback of the bundle stream when the route exists
    on both ends, the "older host has no prepare" catches in the clients, and the
    manifest version 1 and 2 readers.

## 4. Contract

In `packages/contracts/src/session-continuation.ts`. Hosts are named by
installation id, as `sourceHostId` is now. Workers do not change these shapes
without the plan.

```ts
export type SessionContinuationFailure =
  | SessionSyncFailure            // from the target's sync
  | 'target-unreachable'          // the source host could not dial the target
  | 'background-work'             // background subagents still run

export type SessionContinuation =
  | { state: 'pending'; targetHostId: string; targetLabel: string; acceptedAt: number; questionId?: string; nextPrompt?: string }
  | { state: 'continuing'; targetHostId: string; targetLabel: string; step: 'checkpoint' | 'transfer' | 'sync' }
  | { state: 'continued'; targetHostId: string; targetLabel: string; at: number }
  | { state: 'failed'; targetHostId: string; targetLabel: string; reason: SessionContinuationFailure; message: string }

export interface SessionContinuationTarget {
  hostId: string                  // installation id
  label: string
  os: 'macos' | 'windows' | 'linux' | null
  /** Null when the host can take the session; else why not, in words. */
  reason: string | null
}
```

RPC methods (`rpc.ts`, `host-api.ts`, `rpc-planes.ts` as `execution`,
`permissions.ts`, the preload bridge):

| Method | Permission | Does |
|---|---|---|
| `sessionContinuationTargets({ sessionId })` → `{ targets }` | `host.sessions.read` | The hosts this host reaches for the caller, with reasons: offline, not paired, provider not signed in. |
| `sessionContinue({ sessionId, targetHostId, questionId?, nextPrompt? })` → `SessionContinuation` | `drive.prompt` | Starts or schedules a continuation. Refused while one is `pending` or `continuing`. |
| `sessionContinueCancel({ sessionId })` | `drive.prompt` | Cancels a `pending` one. |
| `sessionContinuationDismiss({ sessionId })` | `drive.prompt` | Clears a `failed` or `continued` row. |
| `sessionRepositoryReceive({ sessionId, size, head })` → `{ transferId, uploadSecret }` | `drive.prompt` | Host to host: opens a push. The bytes go to `PUT /session-bundles/<transferId>` with the secret. |
| `sessionNewerCopy({ sessionId, hostId })` | `drive.prompt` on the session | Host to host: the caller holds a newer copy. Sets the note of decision 14. |

`SessionPrepareRequest` and `PromptOptions` get `receivedTransferId?: string`: the
sync reads the pushed file instead of dialing a source.

State reaches clients as rule 5 of `running-turn-open.md` says: `continuation`
in the watch reply, and the event `session_continuation` for each change.

`QuestionRequest.kind` gets `'continue-host'` with
`continueHost: { chosenHostId?: string; reason?: string; targets: SessionContinuationTarget[] }`.
The client answers with `respondQuestion` and the answers of
`continueHostAnswers` (`{ status: 'chosen', hostId }` or `{ status: 'declined' }`);
the tool reads them with `parseContinueHostAnswers`. Both are in
`session-continuation.ts`, and every client uses them.

The setup card gets the step id `sync` (`contracts/src/setup-card.ts`), with the
sub-steps of today's sync card: fetch, preflight, checkout, thread, records.

## 5. Owners on the host

| File | Owns |
|---|---|
| `execution/sessions/session-continuations.ts` (new) | The state machine, its table, the run at idle, the push, `nextPrompt`. |
| `execution/agents/tools/continue-on-host-tool.ts` (new) | The tool, the host match, the card. |
| `execution/sessions/session-sync.ts` | The sync as a setup step: sources (pull, pushed file, cloud), restore of each repository, thread import, the newer copy note. |
| `execution/sessions/run-launcher.ts` | Runs the `sync` setup step before the provider, as it runs the `repository` step. |
| `sync/sessions/session-archive-writer.ts`, `session-manifest.ts`, `session-repository.ts` | Manifest v3, per-repository capture, checkpoints. |
| `git/session-code-restore.ts`, `git/session-snapshots.ts` | Restore and snapshot of each repository. |
| `execution/agents/acp/acp-backend.ts`, `antigravity.ts` | agy thread files and native import. |
| `transport/handlers/session-repository-handlers.ts`, `transport/session-bundle-route.ts` | Receive and the `PUT` route. |

`SessionRuntime` only wires these. Turn end and idle come from session statuses.

## 6. Desktop and web

- `SessionActionRow.svelte`: remove `RunOnPicker` for a started session. Add a
  host-icon `SessionAction` ("Continue on another host…"), disabled with a reason
  while a continuation is `pending` or `continuing`, or for a person without
  `drive.prompt`. Mid-turn it stays enabled and makes a `pending` continuation.
- Command palette and `SessionContextMenu.svelte`: the same action.
- The host list is the Run on picker (`RunOnPicker.svelte`) in its `continue`
  mode, opened from the host icon of the action row (the palette and the session
  menu open it there too): the session's host marked current, then the targets
  from a store, each that cannot take the session disabled with its reason. A
  pick calls `sessionContinue`. The picker keeps its keyboard handling and gives
  focus back to the composer. Mobile uses the draft's Environment screen in the
  same mode.
- The `continue-host` question card in `components/conversation/`.
- A notice above the composer, as T3's `ThreadHandoffBanner` (b365b19): its
  header is the title of the state, never a generic label such as "Note", with
  a detail line under it. `pending` (info, "Continues on <host> after this
  turn", "Sending a message keeps it here instead.", **Keep here**),
  `continuing` (info, "Continuing on <host>…", no detail), `failed` (caution,
  "Could not continue on <host>", the short reason, **Try again** opens the host
  picker, **Dismiss**), and `continued` (note, "This session continues on
  <host>", "Its next turn runs there.", **Open on <host>** when this device
  reaches it, **Dismiss**). Desktop, web, and mobile use the same words.
- The answered `continue-host` card stays as one line, "Continued on <host>" or
  "Stayed here": the host records the answer (`question_answered`, with the
  chosen host's `hostLabel`).
- On `continued`, the tab follows the session to the target host.
- The `sync` setup step on the setup card, with Retry on a failed turn.
- State in `session-continuations.store.svelte.ts`, not in components.
- `RunHostChanges` stays only for a gone host and for a source host that is offline
  (the cloud path). Its `prepare` on pick goes away.

## 7. Mobile

Follow `apps/mobile/AGENTS.md` and `.agents/skills/solus-mobile/SKILL.md`. Port
from T3 #44775 and adapt to Solus data: `ThreadHandoffSheet.tsx`,
`HandoffRequestCard.tsx`, `ThreadHandoffCard.tsx` (the notice), the long-press
entry in `thread-list-v2-items.tsx`, the command palette entry, and the thread
header. Name them in Solus words. On `continued`, call `moveConversation`. Show the
`sync` setup step and Retry. Record the port in `apps/mobile/UPSTREAM.md`.

## 8. Tests

- The state machine: idle start, mid-turn `pending`, a prompt cancels, cancel,
  restart in each state, failure releases, a second request refused.
- Push: a target that cannot dial the source takes the session.
- The newer copy note: a prompt with no `knownHead` pulls first; the note clears.
- Sync setup: the prompt survives a restart during the sync; a failed sync leaves
  a failed turn that Retry runs; Stop ends the sync.
- Checkpoint: an edit after the last turn, and a new untracked file, arrive.
- Manifest v3: a codebase session with two members restores both; a member with
  no remote travels as a bundle.
- Antigravity: an import of agy files, and the fall back to handoff when agy
  refuses them.
- The tool: a host named by words matches one target; accept; decline; no match.
- Desktop, web, and mobile: the action replaces the picker; the host picker in its continue mode;
  the card; the notice; the follow on `continued`.
- A Lab case with the Replay provider: continue host A to host B mid-turn, with an
  edit after the turn, where B cannot dial A; then a prompt on A pulls.

## 9. Order of work

0. **Phase 0, Antigravity** (one real run, with maintainer approval: it costs
   money). Copy an agy session's `conversations/<id>.db` and `brain/<id>/` to a
   second profile and call `session/resume` there in another folder. The result
   decides between decision 12's native path and its handoff fall back.
1. **Contracts** (§4) on a feature branch, committed first.
2. In parallel, from that commit, in separate worktrees:
   - **Host: continuation.** §5 rows 1, 2, and 8; the push; the note.
   - **Host: session repository.** §5 rows 3 to 7: sync setup, manifest v3,
     checkpoints, per-repository restore, Antigravity files.
   - **Desktop and web** (§6).
   - **Mobile** (§7).
3. Merge, the Lab case, the user docs (`docs/user/saving-sessions.md`).

## Session repository notes

What the host side of §5 rows 3 to 7 does, where the plan left a choice:

- **Which members travel.** Every `git` member of the session's codebase. One
  with a snapshot base of the session (the working repository, and each member
  a turn changed) travels whole: snapshots and bundles. The target copies a light member from its remote (or fetches the checkout it
  has) into a worktree at that sha. A sha the remote lacks gives the branch tip
  and a warning row; a member with no remote gives the warning row "No remote to
  copy from. It stays on its host." Neither fails the sync.
- **Manifest version 3** (`session-manifest.ts`): `repositories` names each one
  (`name`, `working`, `repositoryKey`, `remoteUrl` without credentials, `baseSha`,
  `ownsWorktree`, `sessionPaths`); `unchangedMembers` names the light ones; each turn has `code`, one entry for each
  repository it captured; `checkpoint` holds the last checkpoint. A thread file
  can be `whole` (agy's database): a capture that changed it carries it all.
- **A member with no remote** starts on the target as an empty repository in the
  projects folder, on the unborn branch `solus/unborn`, and its first bundle
  carries its whole history.
- **The note** is the column `session_storage.newer_copy_host_id` (sqlite
  migration 0023; the `session_continuations` table is 0024), written by `SessionSync.markNewerCopy`. A host with no copy of the
  session keeps no note. The sync pulls from the note's host before the
  client's `sourceHostId`.
- **After its sync** a run works where the session is on this host: the folder
  the sync restored (or, when the host was current, its own checkout of the
  session), with no worktree base and no repository copy. A sender's context
  can name another host's paths (a continuation's `nextPrompt`). A sync that
  moved the session continues the imported thread, also for a sender that did
  not name it.
- **`receivedBundle`** is an optional dependency of `SessionSync`: the receive
  store wires it. Without it, a `receivedTransferId` fails the sync with
  `no-repository`.

## Phase 0 results

Run on 2026-11-30 with agy 1.5.20 (the managed install), in throwaway folders
and two throwaway profiles. The profiles signed in with the host's Google sign-in
the way Solus does (`oauth-personal`, the launch environment of
`antigravityEnvironment`). The folders were deleted after the run.

1. Profile A, folder A: `session/new`, then one prompt on `gemini-3.8-flash-low`.
   The account's quota was spent ("Individual quota reached", reset in about 76
   hours), so agy answered with that notice and no model ran. agy wrote
   `antigravity-acp/conversations/<id>.db` (WAL mode), `brain/<id>/` (transcripts
   under `.system_generated/logs/`), and a row in `conversation_summaries.db`.
   The database holds the folder of the session.
2. Profile B, before the copy: `session/resume` of the id fails with
   `-32603 Failed to read session <id>; retry, or load it with session/load`.
3. The copy: `sqlite3 <db> ".backup <copy>"` after the process of profile A
   exited, and `cp -R brain/<id>/`. Nothing else.
4. Profile B, folder B: `session/load` replays the thread from the copy: the
   user prompt and agy's answer. `session/resume` accepts the id, takes folder B
   (agy's log: `Loading/Resuming session: <id>, cwd: <folder B>`), and a prompt
   in it ends with `end_turn`.

**Decision: the native path, with the handoff fall back.** agy takes a copied
session in another profile and another folder, and replays its history from the
copy. Not proven: that the model reads that history, because no model ran. The
fall back covers a refusal: a resume that fails starts a new agy session with the
handoff text, as for a lost place. Open: repeat one turn that asks for a word from
before the copy after the quota resets.

## Integration notes

The merge of the four branches (2026-11-30) made these choices:

- **Migrations.** Both host branches added sqlite migration 0023 for
  `newer_copy_host_id`. 0023 is `0023_session_newer_copy_host`; the
  `session_continuations` table is `0024_session_continuations`, generated
  with `bun run db:generate`, so the journal and the snapshots agree.
- **One owner each.** `SessionArchiveWriter.checkpoint`,
  `SessionSync.markNewerCopy` and `newerCopyOf`, and the one `sessionNewerCopy`
  handler come from the session repository branch. `SessionSyncDeps.receivedBundle`
  reads `SessionBundleReceipts.receivedBundlePath` (`boot-server.ts`). The push
  uses the `PUT` route only; the chunked RPC is gone.
- **The end of a sync.** A host publishes a prompt's sync as the `sync` step of
  the turn's setup card, and a prepare's sync as the `session-sync-<id>` card.
  `sessionSyncEnd` (`client-core/session-sync-card.ts`) reads both. The
  continuation's follower on the source host, `RunHostChanges.syncCardChanged`
  on desktop and web, and the mobile conversation use it. A `sync` step that
  ends while its turn runs only confirms the run host; the tab reads the
  host's session info when the session is idle.
- **Mobile long press.** The session list row reads the continuation of the
  session's open conversation, with no new watch, and disables the entry with
  the reason, as the header and the palette do. A session with no open
  conversation leaves the entry enabled; its sheet then disables the hosts.

**Lab run (2026-11-30).** The cloud scenario `continue-on-host`
(`packages/lab/scenarios/cloud/continue-on-host.ts`, with
`SOLUS_SESSION_STORAGE=off`) passes 53 checks with the mock agent: A reaches B
and B does not reach A; `pending` during a turn, then `continuing` and
`continued`, seen by a second client; B has the same session id and head, the
turns' edits, an edit and a new file after the last turn, and the thread file,
and its sync read the pushed file; cancel by a prompt and by
`sessionContinueCancel`; a prompt on A with no `knownHead` pulls from B first;
a failure to an offline target leaves the session on A; a `pending` row runs
after a restart of A; `continue_on_host` and its card. The run found four
faults, fixed with unit tests: the manifest's remote URL (configured, not this
host's `insteadOf` rewrite), one manifest name for one repository across
hosts, the device of a sync that clones, and a continuation that started while
a queued turn was starting. Recipe and limits:
`.claude/skills/verify-multiplayer/features/continue-on-host.md`.

The person's other
edits and new files there stay on the source, and the host picker says how many
(decision 10).

Not verified yet. These need real hosts, a browser, and a device:

- The push over a real network and the `PUT /session-bundles/<transferId>`
  route between two hosts.
- The desktop and web UI: the action, the dialog, the card, the notice, the
  follow on `continued`, and the `sync` setup step with Retry.
- The mobile UI on iOS and Android: the header, palette, and long-press
  entries, the Environment screen in its continue mode, the card, the notice, and the follow on `continued`.
- A manifest v3 session with two codebase members, one of them with no remote,
  between two real hosts.
- Antigravity: one turn after the copy that asks for a word from before it
  (Phase 0 left this open).

## 10. Not in this plan

- The cloud copy. It turns on with `SOLUS_SESSION_STORAGE`, soon. A continuation
  takes the cloud path only when the source host is offline.
