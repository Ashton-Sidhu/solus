# Continue on another host

A person moves a started session to another of their hosts, and its next turn runs there. The host the session is on (the source) takes a checkpoint, pushes the session repository to the target, starts the target's sync, follows it, and writes `continued`; the target never dials the source. During a turn the continuation waits as `pending`; a prompt or **Keep here** cancels it; a failure leaves the session on the source. An agent asks for it with `continue_on_host`, and the person answers its card (`docs/plans/continue-on-another-host.md`).

## Sub-features

- A source host that reaches the target, and a target that does not reach the source (host to host push, `PUT /session-bundles/<transferId>`).
- `pending` while a turn or a queued run holds the session; `continuing` (checkpoint, transfer, sync); `continued`; `failed` with a reason.
- The state in the watch reply (`continuation`) and in the `session_continuation` event, on every client that watches.
- The live code state: the edits of each turn, edits after the last turn, and new untracked files (the checkpoint).
- The provider thread file, imported on the target.
- Cancel: a prompt after acceptance (new instructions win), and `sessionContinueCancel`.
- The newer copy note: a prompt on the old source with no `knownHead` runs its turn's `sync` setup step, which pulls from the newer host first.
- A `pending` row that survives a restart of the source and runs when the source is idle (after the turn the restart continues).
- `continue_on_host`: the card names the matched host; the answer is `continueHostAnswers` (`{status:'chosen', hostId}`).

## How to get to it (user POV)

Desktop and web: the host icon in the session action bar, the command palette, or the session's context menu. Phone: the thread header menu, the command palette, or a long press on the session. An agent asks with a card; nothing moves until the person clicks **Continue**. The notice above the composer is one line in a callout: `pending` (**Keep here**), continuing, or the failure (**Try again**, **Dismiss**).

## Driving it with the Lab

From this checkout:

```bash
bun lab build
SOLUS_REPO="$PWD" SOLUS_CLOUD_DIR=/Users/sidhu/solus-cloud SOLUS_SESSION_STORAGE=off bun lab up --cloud
SOLUS_REPO="$PWD" SOLUS_CLOUD_DIR=/Users/sidhu/solus-cloud SOLUS_SESSION_STORAGE=off bun lab run continue-on-host --cloud
bun lab down
```

`SOLUS_SESSION_STORAGE=off` keeps the cloud copy out, so only the host to host push can carry the session. The scenario (`packages/lab/scenarios/cloud/continue-on-host.ts`) boots two hosts registered to alice and proves each step from a second surface: the other host's RPC answers (`getSessionInfos`, `sessionContinuationTargets`, `hostIntroductionsList`), a second client's watch reply and events, the mock agent's run records, the thread files, and the host logs (`session_sync_fetched` names the source of a sync: `push`, `host`, or `cloud`; `continuation_continued`; `remote_host_phase`). Evidence: `.solus-local/lab-cloud/evidence/run-<time>/`.

## Gotchas

- **One-way reach.** Both hosts are introduced, then B forgets A (`hostIntroductionForget`) and restarts. A forgotten host has no identity key on B, so B cannot prove A's `http:` route, and the host mesh never introduces a forgotten pair again. Step 1 checks it from both sides.
- **A Git server.** The Lab serves no HTTPS, and a host clones only an https or ssh URL. The project's origin is `https://git.lab.invalid/lab/project.git`; each host's own `HOME/.gitconfig` maps it to the local bare repository with `url.<path>.insteadOf`, as a mirror would. The manifest records the configured URL (`git config remote.origin.url`), not this host's rewrite of it.
- **Sessions in worktrees.** Each session starts in a worktree of its own (`worktreeBaseBranch: 'main'`), as Solus starts a session in a project. A session that works in the project's own folder (a shared checkout) carries only the paths its turns changed (`ownsWorktree: false`, `restores only the session paths from a shared checkout` in `tests/unit/session-code-restore.test.ts`): a person's other edits and new files there stay on the source. That conflicts with decision 10 of the plan ("the whole worktree, untracked files included") and is open for a maintainer decision; the scenario does not cover it.
- **The mock agent.** The mock takes turn checkpoints as the Claude and Codex adapters do, and emits its tool events under the run's own thread. Each session resumes its own thread id (`thread-<tag>`), so thread files on B do not collide.
- **Claude readiness.** A target's readiness asks the real `claude auth status`, which is signed out under a Lab host's `HOME`. Both hosts get a stand-in `claude` on their `PATH` that answers signed in; no credential is involved. Without it, `continue_on_host` shows B as "Claude Code is not signed in there".
- **Queued prompts.** The mock has no steer, so the prompt that cancels a pending continuation is sent with `delivery: 'queue'`. A queued turn that follows a turn at once adds no idle status between them: read the agent's run record (`mock-runs.ndjson`), not a count of status ends.
- **Log timing.** A host writes a log entry a moment after the state event that a client sees: read log checks with `ctx.until`.
- **Not covered.** The desktop, web, and mobile screens (unit tests: `continue-host-card`, `session-continuations-store`, `run-host-changes`, `sync-setup-retry`, mobile `session-continuation`, `ContinueHostRequestCard`); a codebase session with two members between two hosts; Antigravity.
