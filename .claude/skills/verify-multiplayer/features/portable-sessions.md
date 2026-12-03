# Portable sessions

A signed-in person can continue one session on another host. Each ended turn is a Git commit. The next host restores the same code and provider thread before it runs.

## Sub-features

- Cloud push and fetch through the local Git storage provider.
- A host to host fallback when the cloud keeps no session copies (`SESSION_CLOUD_SYNC=false`).
- A typed failure when the source host is offline and the cloud keeps no copy.
- Fork from a source session on another host.

## How to get to it (user POV)

Run a turn in a Git project. Pick another host in Run on and send the next prompt. The session keeps its id and history.

## Driving it with the Lab

From this checkout, run `bun lab build`. Then run `SOLUS_REPO="$PWD" SOLUS_CLOUD_DIR=/Users/sidhu/solus-cloud SOLUS_SESSION_STORAGE=local-git bun lab up --cloud` and `SOLUS_REPO="$PWD" SOLUS_CLOUD_DIR=/Users/sidhu/solus-cloud SOLUS_SESSION_STORAGE=local-git bun lab run portable-sessions --cloud`. Run `bun lab down` when done. The run writes checks and host logs under `.solus-local/lab-cloud/evidence/`.

The host to host fallback and the source-offline failure are in `sessions-without-cloud-copy`. It needs a cloud that keeps no session copies: start it with `SESSION_CLOUD_SYNC=false` before `bun lab up --cloud`, then run `bun lab run sessions-without-cloud-copy --cloud`. Each scenario stops at its start when the cloud has the other setting.

## Gotchas

- Run `bun install` in a fresh worktree before starting the cloud; it supplies `node_modules/expo/tsconfig.base.json`. The Lab introduces its two hosts to give their local HTTP routes verified identity keys.
- When a cloud push is still pending and the last host is offline, source choice retries the cloud for at most 15 seconds. Stop cancels this wait.
- The prompt context puts `forked` on the session. `forkSourceSessionId` and the source head go on the prompt options.
- No scenario covers the refused push (`SESSION_DIVERGED`) and its two recovery actions now. The scenario made the refused push with the per-host switch, which was removed: Solus Cloud's `SESSION_CLOUD_SYNC` applies to every host. A new way to give host A an unpushed turn is necessary, for example a turn while its person is signed out. The organization read-standing case still needs a persona with read-only standing on a published organization session.
