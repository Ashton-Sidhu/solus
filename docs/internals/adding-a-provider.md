# Adding a provider

Use the [shared ACP backend](../../packages/server/src/execution/agents/acp/acp-backend.ts) when the agent speaks ACP. The [Antigravity adapter](../../packages/server/src/execution/agents/acp/antigravity.ts) shows where to handle agent-specific differences. For a different protocol, implement [AgentBackend](../../packages/server/src/execution/agents/agent-backend.ts). Keep protocol quirks in the adapter so orchestration and clients see the same behavior across providers.

## Capability boundaries

Interactive sessions, unattended work, and Solus tools require separate decisions. An agent that can answer a prompt may still need a person to sign in, or lack the tool support needed to return a result. Derive the client choices from the same [contracts](../../packages/contracts/src/types.ts) that admit the request. Check desktop, web, and mobile against a remote host as well as a local one.

A host may run the same provider for several people. Verify where the provider actually stores credentials and history. Separate profile directories can still share an OS keychain. If a different person or host cannot resume a native session, hand off the conversation without moving the original credentials.

ACP accepts MCP servers when starting or resuming a session. Keep the tool endpoint stable for that session while binding its authority to the current run. Otherwise a resumed agent may call tools with a previous turn’s permissions.

## Antigravity traps

A recurring job can finish its prompt and send the result later. Sending a second prompt to wake the session produces duplicate replies. Keep the original thread responsible for [background work](../../packages/server/src/execution/agents/acp/acp-agent-work.ts).

Antigravity can present a failed API call as an ordinary answer. The [turn outcome adapter](../../packages/server/src/execution/agents/acp/antigravity-turn-outcome.ts) checks the provider’s own session log so clients and automations agree on whether the request succeeded.

Exercise stop, resume, steering, and a provider switch while work is outstanding. Verify that a denied action stays denied and that a failed turn is reported as a failure. Use a disposable profile and a temporary `SOLUS_DATA_DIR`. Keep setup and sign-in instructions in the [user guides](../user/).
