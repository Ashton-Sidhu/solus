# Multiplayer work storage through real Cloudflare

`lab-proof.ts` starts the Lab's isolated record service with the production
Artifacts adapter. Alice writes; Bob reads edits, archived revisions, restores,
and a live document update; Carol cannot read the organization work. A separate
local host publishes an HTML work and its history. Publication must return only
after Cloudflare accepts the archive. Each disposable remote is deleted and its
404 response is checked at the end. No deployment is made.

Set `SOLUS_LAB_ENTRY` to the current light Lab build. Run from this worktree:

```sh
SOLUS_LAB_ENTRY="$PWD/.solus-local/lab-build/standalone.js" \
SOLUS_LAB_AUTH_HOME="$HOME" \
HOME="$PWD/.solus-local/lab-home" \
CODEX_HOME="$PWD/.solus-local/lab-home/.codex" \
bun --tsconfig-override ./tsconfig.json scripts/proof/artifacts/lab-proof.ts
```

The cf CLI refreshes its existing login. Credentials remain in memory and child
environments. The default namespace is used; only new synthetic work repositories
are removed. Evidence is `.solus-local/lab-cloud/evidence/artifacts/summary.json`.
The broad multiplayer suite is a separate run; this proof does not imply that
session sharing, runner delegations, seats, or client screens pass.
