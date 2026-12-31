# Providers

Adapted from T3 Code's internal docs (MIT).

Provider protocols, credentials, permissions, and capabilities belong behind the [`AgentBackend`](../../packages/server/src/execution/agents/agent-backend.ts) adapter. Orchestration and clients should read the metadata a backend declares, not branch on provider ids. To add a provider, start with [adding a provider](./adding-a-provider.md).

## Identity and integration shape

- **Solus ids are primary; provider ids are references.** One session can span several provider sessions after a provider switch or a handoff. [Session lineage](../../packages/server/src/data/sessions/session-lineage.ts) keys each provider session id together with its provider. Never look up a native id without its provider and session. A child agent's turn completion must not end its parent's run, and events from an earlier run's turn must not reach the current one.
- **Route by seat and provider instance, not by provider id.** On a shared host each person signs in with their own seat, and a [provider instance](../../packages/contracts/src/provider-instances.ts) can set its own binary, home, and environment. Provider processes, model catalogs, and [runtimes](../../packages/server/src/execution/seats/provider-runtime.ts) are keyed by the person's seat or instance, never by provider id alone. An instance with its own home drops the provider API keys and tokens it would otherwise inherit from the host environment. A turn runs on the login of the person who started it ([sharing](../user/sharing.md#roles)).
- **One shared ACP backend.** Agents that speak ACP run through the [shared ACP backend](../../packages/server/src/execution/agents/acp/acp-backend.ts) with an [`AcpAgent`](../../packages/server/src/execution/agents/acp/acp-agent.ts) definition; Antigravity is the only one today. Put agent-specific behavior behind an `AcpAgent` hook, not behind a check of the agent id inside the shared backend. Claude Code (through the Claude Agent SDK) and Codex (through `codex app-server`) implement `AgentBackend` directly.

## Honest capabilities and permissions

- **Declare only what the provider supports.** The permission and plan pickers on desktop, web, and mobile read `capabilities` from the backend's metadata. A capability left on that fails at runtime is a bug. A backend that cannot fork natively sets `supportsNativeFork` to false, and the host then forks by handing the transcript to a fresh provider session, the same [handoff](../../packages/server/src/execution/agents/session-handoff.ts) a provider switch uses.
- **Claude Code and Codex enforce permission modes natively.** Codex maps each mode to its own sandbox and approval policy. When managed requirements disallow modes, the backend reports the allowed ones as `managedPermissionModes`, and a disallowed mode [falls back](../../packages/contracts/src/managed-permission-modes.ts) to Supervised, else the first allowed mode ([permission modes](../user/permission-modes.md#codex-managed-requirements)).
- **ACP has no standard permission modes, so Solus answers for it.** The shared backend [answers each permission request](../../packages/server/src/execution/agents/acp/acp-permissions.ts) from the session's mode and the ACP tool kind, and switches the agent's own `plan` or `auto` mode only when the agent offers it. An unattended run denies anything that would ask a person. Answer with the agent's own option ids, and cancel when no allow or reject option fits.
- **Solus tools are approved once.** A Solus tool that requires approval is refused in plan mode. Otherwise Claude Code and ACP agents approve it through their own permission request, so the tool endpoint does not ask again; for Codex the backend asks the person itself, except in Full access.

## Process, setup, and security boundaries

- **Model refresh stays passive.** It runs only when the provider's CLI is installed and signed in ([reported-models.ts](../../packages/server/src/execution/agents/reported-models.ts)). ACP agents report models only after a session opens, so the ACP refresh opens a probe session with no MCP servers in a throwaway folder, then deletes it.
- **Updates go only through an install Solus can prove it owns.** Solus updates copies it installed in its own folder, after checking the release digest, and a Codex npm install it verified from the resolved path. Every other install is reported with its own installer's command ([software-adapter.ts](../../packages/server/src/updates/software-adapter.ts), [agent updates](../user/agent-updates.md)).
- **Attachments stay outside the project.** Uploads live in the [data directory](../../packages/server/src/data/assets/attachment-store.ts), never in the project tree. An ACP agent may [read files](../../packages/server/src/execution/agents/acp/acp-client-files.ts) inside the session folders and the exact files named in the turn, nothing else.
- **Solus tools come from the host's own MCP endpoint.** Each run gets a bearer that selects a [run binding](../../packages/server/src/execution/agents/tools/agent-tool-endpoint.ts). A session keeps one token across runs so a resumed agent's endpoint stays valid, while each run binds its own tools, mode, and person. Between runs, calls fail. See [host authentication](./04_host-auth.md#mcp-clients-and-agent-tools).

## Model profiles

The bundled [`model-profiles.json`](../../packages/contracts/src/model-profiles.json) lets a host start offline. Hosts also download it from `main` once a day and cache it ([model-profiles-service.ts](../../packages/server/src/updates/model-profiles-service.ts)). A cached copy replaces the bundled list at startup without comparing them, so a change reaches existing hosts only after it lands on `main`.

Released hosts parse that file with their own schema. A host that cannot parse it keeps its old list and stops updating. Keep changes readable by released versions: removing or renaming a field they require, or adding a reasoning level they do not know, breaks them.

## Cross-provider traps and testing

The [Replay (dev) provider](../operations/00_development.md#replay-provider) streams recorded events through the real session runtime and clients. It tests everything after the adapter and nothing inside it. Prove adapter behavior against the real provider with a disposable profile and a temporary `SOLUS_DATA_DIR`, as [adding a provider](./adding-a-provider.md) describes.

Traps that have broken adapters:

- **Lazy advertisement.** ACP agents report modes, models, and reasoning levels only after a session opens. Apply settings after setup, and skip a stored reasoning level the agent does not offer.
- **Goals run differently on each provider.** Codex starts a goal turn by itself whenever a goal is active and no turn runs: after a turn ends, when a goal becomes active, and when a thread loads. A turn that no run owns spends tokens that nobody sees or can stop. So the run takes over each next goal turn, and a Codex goal is paused in Codex whenever its session has no run. The next run makes it active again after its own turn starts. To hold a goal, the host must pause it and also stop the turn that Codex already started. Claude Code has no goal loop: its goal is a Solus record that follows the session's turns. An Antigravity goal lives inside one turn and cannot pause. [`GoalHolds`](../../packages/server/src/execution/sessions/goal-holds.ts) marks the goals that Solus paused, so a goal that a person paused does not continue on pull request news.
- **Early Stop.** A Stop that arrives before the provider reports its turn id must be kept and sent once the turn starts. Dropping it strands the turn.
- **Work outliving a turn.** Background tasks and subagents can report after the turn settles. Report them through `hasBackgroundTasks` and `background-work-ended`; otherwise the host settles them as killed when the turn exits. After a provider switch, the old provider's background work keeps running until it ends.
- **Terminal settlement.** Completion, Stop, provider error, and process exit must all clear the session's pending permission and question requests.
- **Usage limits.** Report a quota or rate limit as a `rate_limit` event with its reset time when known, so the session parks and queues prompts instead of failing.
- **Symlinked paths.** Compare canonical paths. macOS `/tmp` resolves to `/private/tmp`, and a check on the raw path refuses files it should allow.
