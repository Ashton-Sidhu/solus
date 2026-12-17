# Background compaction

When the context of a session is almost full, the agent compacts it: it replaces the old part of the conversation with a summary. Usually the turn stops while the agent writes the summary.

With background compaction, the agent writes the summary before the context is full, while the turn continues. When the context is full, the summary is ready and the turn does not wait.

Solus turns background compaction on for Claude Code and Codex.

## Turn it off

1. Open Settings → Providers.
2. Select a Claude or Codex instance.
3. In **Runtime**, set **Background compaction** to off.
4. Select **Save changes**.

The setting applies to new turns of that instance on this host. A turn that runs now keeps its setting.

A summary still uses tokens if the conversation changes and the agent discards it.

Changes you make on desktop or web also apply when you start a session on mobile. Antigravity does not offer this setting.
