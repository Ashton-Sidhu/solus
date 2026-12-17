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

## How it works

- **Claude Code.** Solus gives `precomputeCompactionEnabled` to Claude Code as a flag setting for each turn. A flag setting has priority over the user and project `settings.json` files. Claude Code uses the setting only when auto-compact is on and when Anthropic makes the feature available to the account.
- **Codex.** Solus gives `features.async_compaction` to Codex in the configuration of each thread. This value has priority over `config.toml`. Solus tells Codex to start the summary at 85% of the context window. Codex stops the turn to compact at 90%, so the summary is usually ready in time, and a long session compacts less frequently than with the Codex default of 65%. To use a different percentage, set `features.async_compaction.model_async_compact_threshold_percent` in `config.toml`. Solus keeps your value. Solus uses the Codex default of 65% when:
  - Codex is older than 0.163.0. These versions do not accept a percentage.
  - `config.toml` sets `model_auto_compact_token_limit`. Codex stops the turn to compact at that limit, so a summary that starts later cannot run in the background.
  - Solus cannot read the Codex configuration.

  Codex uses the feature only with a model provider that compacts on the OpenAI side, and not together with `features.token_budget`. Codex marks this feature as under development.

If the conversation changes before the agent uses a summary, the agent discards it. The tokens of a discarded summary are used.

The conversation shows the same compaction divider as before when the agent applies a summary.

Google Antigravity does not have this setting.

The mobile app does not show this setting. A choice that you make on desktop or web applies to sessions that you start from mobile too, because the host applies it.

A host with an older Solus version does not know this setting. Such a host refuses to save an instance that has background compaction off.
