# SQLite fixtures

Load this reference only when inspecting or seeding local Solus state directly.

## Select the correct database

The host's database is `<data-dir>/solus.db`. For `bun run dev:headless` the
data directory is `.solus-dev/headless`. In a linked worktree, `bun run dev`
uses `.solus-dev/data`; in the main checkout it runs on the developer's live
`~/.solus`, so never write fixtures there. Never open `~/.solus/solus.db` or the desktop app's
`userData` for writing: the seed reads them through a read-only snapshot, and
so should you.

Start the instance once before seeding so all migrations have run, then stop it
before writes so you do not race the host or a cached projection. To start over
from the developer's data, delete the data directory or run
`bun run dev:seed`.

## Inspect and write

Use the `sqlite3` CLI. Reads can run while the host is up:

```bash
sqlite3 -readonly .solus-dev/headless/solus.db \
  "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name"
sqlite3 -readonly .solus-dev/headless/solus.db "PRAGMA table_info(session_records)"
```

Inspect current columns before writing a fixture; the schema in
`packages/server/src/db/schema/` and the migrations in
`packages/server/drizzle/sqlite/` are the source of truth. Put a fixture in a
file and apply it in one transaction with the host stopped:

```bash
sqlite3 .solus-dev/headless/solus.db < /tmp/solus-fixture.sql   # BEGIN; ... COMMIT;
```

## Seed data carefully

Sessions live in `session_records`, with their transcripts in
`session_transcripts`; codebases and checkouts in `codebases` and
`codebase_checkouts`; projects in `projects`; works in `works` and
`work_revisions`. Several columns hold JSON that must decode against the types
in `packages/contracts`. The safest start is a row the app wrote itself: create
a session through the UI, copy its rows, and edit them. Keep identifiers
unique, keep host, owner, and organization columns equal to the rows the seed
left (the seed rewrote `*host_id` to this dev host), and keep related IDs
consistent.

Direct writes suit ephemeral visual states, edge-case counts, long titles, long
transcripts, and similar UI fixtures. They do not exercise the code that
normally writes those rows, so do not use them to claim backend behavior works.
Use the app, its RPCs, or its agent tools for behavior tests, and mint pairing
links with `bun scripts/agent/pair.ts` rather than editing auth tables.
