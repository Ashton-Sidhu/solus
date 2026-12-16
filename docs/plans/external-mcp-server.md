# External MCP server

Status: proposed. Reference: T3 Code at `pingdotgg/t3code` commit `60375a56` (`apps/server/src/mcp/`).

## 1. Problem

Solus gives its tools to each harness in a different way:

- Claude gets an in-process MCP server (`createSdkMcpServer` in `execution/agents/claude/claude-tool-adapter.ts`).
- Codex gets dynamic tools, which are not MCP (`execution/agents/codex/codex-tool-adapter.ts`, the `item/tool/call` branch in `codex-backend.ts`).
- A tool gets the person's authority from an `AsyncLocalStorage` principal that is set when the turn is admitted (`execution/sessions/run-lifecycle.ts`, `credentialScopedAgentTools`).

So each new harness needs a new adapter, and no app outside the host process can use the tools. People want to use Solus from other apps: Claude Desktop, Cursor, Grok, ChatGPT, or their own Claude Code or Codex CLI.

## 2. Decisions

1. **One MCP endpoint on each host.** Every harness and every outside app connects to `/mcp` on the host. After the move, the two tool adapters are deleted.
2. **Two kinds of caller.** A *session caller* is a harness turn. Its token gives its session. A *client caller* is an outside app. Its token gives a person and a grant, and no session. A tool never takes "the calling session" from its arguments.
3. **One access gate.** Every tool declares its access. The endpoint checks it with `authorize()` (`admission/access-policy.ts`), the gate that RPC and the Solus API already use. A tool runs only after the gate passes. There is no second access model.
4. **Outside apps get an allow-list.** A tool is hidden from client callers unless it sets `exposeToApps: true`. About 45 tools are on the list (§7). Harnesses still get every tool.
5. **Integrations only through a session.** No integration tool is on the outside list. To use an integration, an outside app starts a session. The session runs as the person and uses that person's integrations. Integration tokens never leave the host.
6. **Approval moves into the endpoint.** The endpoint asks for approval in the same way for every harness and every outside app. The harnesses do not ask a second time.
7. **Each host is its own OAuth server.** Outside apps sign in with OAuth to the host, as in T3 Code (`apps/server/src/auth/McpOAuth.ts`). This works on a host that is not linked to an account. The person approves the sign-in in the Solus app or with a pairing code. On a linked host, the person can also approve it by signing in to their Solus account (§10).
8. **Cards come from the tool result.** A tool whose card shows in the conversation returns the card's data in its result (`structuredContent`). The event normalizers build the card from the row's own result. No tool depends on a call id that the harness sends in `_meta`. T3 Code does the same (`packages/shared/src/htmlRender.ts`).

## 3. The endpoint

- `POST`, `GET`, and `DELETE` on `/mcp`, on the host's Hono app (`transport/http.ts`). It uses streamable HTTP with the `Server` from `@modelcontextprotocol/server`, which Solus already uses in `integrations/solus-servers/solus-server.ts`.
- A request with an `Origin` header gets `403`. This stops browser requests and DNS rebinding. (T3 Code: `McpHttpServer.ts:400`.)
- A request with no usable token gets `401` with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp"`. There is no default principal and no fallback to `system`.
- Addresses:
  - A harness on the same host uses `http://127.0.0.1:<port>/mcp`. The host always listens on loopback (`boot-server.ts`).
  - An outside app uses the host's tunnel URL or a LAN address, plus `/mcp`. OAuth needs `https://` or `localhost`.

## 4. Callers and tokens

```ts
type McpCaller =
  | { kind: 'session'; requester: `session:${string}`; sessionId: string; run: ActiveRun }
  | { kind: 'client'; requester: `client:${string}`; principal: Principal; grant: McpGrant }

/** Set by the run launcher when a run starts, cleared when it ends. */
interface ActiveRun {
  runId: string
  actor: Actor
  provider: AgentId
  cwd: string
  tools: AgentTool[]          // the run's list, with its integration and app tools
  permissionMode: PermissionMode
  emit(event: NormalizedEvent): void
  abortSignal: AbortSignal
}

interface McpGrant {
  grantId: string
  label: string               // "Claude Desktop"
  level: 'read' | 'write' | 'full'
  scopes: SolusApiScope[]
}
```

### 4.1 Session tokens

- A token is 32 random bytes. The host keeps only its SHA-256 hash, in memory, linked to the Solus `sessionId`. (T3 Code: `McpSessionRegistry.ts`.)
- The host makes the token when the session's provider process or thread starts. It drops the token when the session is released or stopped, or when the session is handed to another provider. A handoff gets a new token.
- The token gives only the session. The actor, cwd, tools, `emit`, and stop signal come from the session's `ActiveRun` when the call arrives.
  - A call between turns is refused: "no active turn".
  - In a shared session, a later turn can work for another person. Each call uses the person of the current turn.
  - A Claude process that stays open between turns keeps its token.
- A host restart drops all session tokens. Restart recovery starts the provider again with a new token.

### 4.2 Client tokens

- The host issues them (§10). Each token is opaque. The host keeps its hash with a grant record in its database: grant id, app label, person, level, scopes, creation time, and expiry. An access token lives one hour. A refresh token lives 30 days.
- Admission reads the grant and gives:
  - an `owner` principal when the host owner approved the sign-in (in the app or with a pairing code);
  - the account's principal (`owner` or `org-member`) when the person approved it with their Solus account on a linked host;
  - and the `McpGrant` in both cases.
- A client token is accepted only on `/mcp`. A normal client token is refused on `/mcp`. (T3 Code: `EnvironmentAuth.ts:723-730`.)

## 5. Tool access

### 5.1 The declaration

`access` is a required field on `AgentTool`, so the compiler finds every tool.

```ts
interface ToolAccess {
  /** The action authorize() checks: a host Permission or a resource action. */
  action: Permission | ResourceActionPath
  /** Where the resource id is in the input, as RESOURCE_LOCATORS does for RPC methods. */
  resource?: (input: unknown, caller: McpCaller) => AccessResource | null
  /** read: allowed for a read grant. write: needs a write grant. destructive: also needs approval. */
  effect: 'read' | 'write' | 'destructive'
  /** The Solus API scope an outside app needs. */
  scope: SolusApiScope
  /** Listed for client callers. False when it is not set. */
  exposeToApps?: true
}
```

`effect: 'destructive'` replaces `requiresApproval`.

### 5.2 The gate

The endpoint runs these checks in this order. A tool runs only when all of them pass.

1. **Caller.** A client caller may call only an `exposeToApps` tool.
2. **Grant.** For a client caller, the tool's `effect` and `scope` must be within the grant.
3. **Person.** `authorize(principal, access.action, access.resource(input, caller))`. The principal is the actor of the active run, or the client's principal.
4. **Settings → Tools switch.** This stays in `executeAgentTool`.
5. **Approval** (§6).
6. **Run.** `execute` runs inside `withActorScope(actor)` and `withWorkspaceToolAuthority(principal)`, with an `AgentToolContext` built from the caller.

`tools/list` uses the same declaration: the caller kind, the grant, and the host permission. Resource checks run only on a call. A session caller gets the `tools` of its active run. When they change, the endpoint sends `notifications/tools/list_changed`.

MCP annotations come from the declaration:
- `effect` becomes `readOnlyHint` and `destructiveHint`.
- `alwaysLoad` becomes `_meta: { "anthropic/alwaysLoad": true }`. T3 Code uses this for Claude (`toolkits/orchestrator/tools.ts:221`).

### 5.3 No principal is never `system`

The endpoint always sets a principal. The host's own work, such as an automation, uses `system` explicitly. So these fallbacks, which treat "no principal" as `system`, are deleted, and a missing principal throws:

- `tool-context.ts:44`
- `app-tools.ts:67`
- `automation-tools.ts:226`
- `webhook-tools.ts:179`
- `insights-tools.ts:44`
- `integrations/add-mcp-server-tool.ts:50`
- `integrations/connect-integration-tool.ts:96`
- `toolMayRead` and `assertToolMay` in `admission/workspace-tool-authority.ts`

### 5.4 Access gaps to fix

These tools can be reached from the harness turns of organization members today:

| Tool | Gap | New declaration |
|---|---|---|
| `solus_config_update` | At the time of this audit, writes to host config and SSH device hosts lacked an access check | `host.admin`, `destructive` |
| `reply_comment`, `resolve_comment` | No access check | `comment` on the work or plan |
| `publish_work`, `pull_work_upstream` | No role check on the local path | `edit` on the work |
| `read_issue` | No check for each person (to confirm) | `read` on the issue |
| `create_automation`, `create_webhook` | With no session, the host user becomes the owner | Record the actor as the owner |
| `solus_session_start` | With no parent, the session runs as the host (`prompt-dispatch.ts:388-399`) | Run as the caller's person |

## 6. Approval

**A session caller with a `destructive` tool.** The endpoint follows the session's permission mode:

- `plan`: refuse.
- `full-access`: run.
- Any other mode: emit the existing `permission_request` card on the session, wait for the person's answer, and use the input-request owner (`execution/sessions/input-requests.ts`).

The harnesses must not ask a second time:
- Claude gets `mcp__solus__*` in `allowedTools`.
- Codex keeps automatic provider approval for tools that require a separate Solus action confirmation. The endpoint checks each action.

For other built-in Solus tools in interactive Codex project sessions, the host can enable Codex tool approval. The adapter verifies the active client, loaded thread, registered server, exact tool, and empty Codex approval form. Only a persistent approval offered by Codex can use **Always allow in this project**. The host verifies that the person who answers started the turn and can change host settings. It stores the project ID, instance ID, server and tool in that person's private provider settings. Codex receives a one-time acceptance. The host reads the approval on each request, so revocation works in open sessions. The settings RPC can revoke approvals and cannot create them. See [Permission modes](../user/permission-modes.md).

**A client caller with a `destructive` tool.**
- If the client supports MCP elicitation, the endpoint asks through elicitation.
- If it does not, a `full` grant runs the tool and any other grant refuses it.

A session that a client starts gets approval cards in Solus as normal. Its highest permission mode comes from the grant level.

## 7. Tools for outside apps

The rule: an outside app acts directly on records. Anything that needs a live environment (a checkout, the browser, a device, a card in a conversation, an integration) it gets by starting a session. T3 Code uses the same rule (`docs/user/outside-agents.md`).

### 7.1 Exposed (`exposeToApps: true`)

| Area | Tools | T3 Code tools they match |
|---|---|---|
| Sessions | `list_agent_targets`, `solus_session_list`, `solus_session_search`, `solus_session_read`, `solus_session_start`, `solus_session_send`, `read_session_exchange`, `solus_session_stop`, `solus_session_organize`, `solus_session_queue` | `t3_thread_*`, `t3_thread_launch`, `orchestrator_capabilities`, `t3_queue` |
| Projects | `solus_project_list`, `solus_project_read`, `solus_project_create`, `solus_project_update` | `t3_project_*` |
| Issues | `list_issues`, `read_issue`, `create_issue`, `comment_issue`, `update_issue_status` | issues |
| Pull requests | `pull_request_list`, `pull_request_read`, `pull_request_create`, `pull_request_update`, `pull_request_respond`, `pull_request_review`, `pull_request_merge`, `ci_logs`, `ci_rerun`, `pull_request_artifact_list`, `pull_request_artifact_read`, `list_thread_pull_requests`, `link`, `unlink`, `list_links` | pullRequests |
| Automations | `create_automation`, `list_automations`, `read_automation`, `update_automation`, `delete_automation`, `run_automation`, `list_automation_runs` | `schedule_task`, `list_scheduled_tasks`, `delete_scheduled_task`, `run_scheduled_task_now` |
| Works | `list_works`, `read_work`, `create_work`, `update_work` | none (T3 Code has no works) |

### 7.2 Inside sessions only

- `browser_*` and `device_*`.
- `render_artifact` and the app tools.
- The webhook tools, `query_insights`, `solus_host_add`, `solus_host_remove`, `solus_host_list`, `connection_status`, `connect_integration`, and `solus_mcp_server_add`.
- `request_secret`, `background_wait`, `solus_checkout_move`, `solus_checkout_status`, `attach_folder`, `watch_pull_request`, and `solus_session_fork`.
- `comment_document`, `reply_comment`, `resolve_comment`, `read_plan`, `publish_work`, `pull_work_upstream`, and `request_work_review`.
- `solus_project_delete`, `solus_config_read`, `solus_config_update`, `solus_theme_read`, and `solus_theme_update`.
- Every integration tool, the integration resource tools, and the app operation tools.

To add a tool to the list, set `exposeToApps`, make it work with no session (§8), and add a test.

A tool that does something else with no calling session gives an app its own text in `outsideAppDescription`. `solus_session_start` does: for an app, a session it starts is a new top-level session, not a child, it sends no report, and with no `cwd` it works in the home folder. T3 Code solves the same problem with two names: `delegate_task` for a thread's child, and `t3_thread_launch` for an outside client.

## 8. Sessions and ids

An outside app never has a session id at the start. T3 Code works the same way (`threadAccess.ts:241-262`).

- **Optional `session_id`.** An exposed tool that acts on a session takes an optional `session_id`. A session caller that leaves it empty gets its own session. A client caller gets: `Pass session_id: this app is not running inside a Solus session.` The app finds ids with `solus_session_list` and `solus_session_search`, or from the result of `solus_session_start`.
  - `solus_session_list` takes `project` or `all_projects` when it has no session.
  - The pull request tools use the checkout of the session they name.
- **Requester key.** Every caller has a requester key: `session:<id>` or `client:<grantId>`. Exchanges use this key instead of `senderSessionId` (`execution/orchestration/exchange.ts`, `exchange-ledger.ts`). Then `solus_session_start`, `solus_session_send`, and `read_session_exchange` work for an outside app, and a request that is sent again is found again. (T3 Code: `requestNamespace`, `McpOAuth.ts:644`.)
- **Sessions that a client starts.** A session that `solus_session_start` starts for a client caller:
  - runs as the client's person, with that person's seat and integrations;
  - gets its organization from `organizationForNew(principal)`;
  - has a permission mode at or below the grant level;
  - is marked "Started by <app label> via MCP" and shows in the person's session list, where it can be opened or stopped like any session.
- **Results.** `solus_session_start` in wait mode waits up to 600 s. For longer work, the app calls `read_session_exchange` or `solus_session_read`.

## 9. Harness configuration

| Harness | Configuration |
|---|---|
| Claude (Agent SDK) | `mcpServers.solus = { type: 'http', url, headers: { Authorization }, timeout: 65 min }`, and `allowedTools: ['mcp__solus__*']`. Tool names stay `mcp__solus__*`, so transcripts do not change. |
| Codex app-server | On `thread/start` and `thread/resume`: `config["mcp_servers.solus"] = { url, http_headers, tool_timeout_sec: 3900 }`. The `alwaysLoad` tools are also put on `mcp_servers["solus-direct"]` with `enabled_tools` and `omit_tools_from: ["deferred"]`, as T3 Code does (`CodexAdapterV2.ts:1680-1767`). `codexToolNameForItem` reads `solus-direct` as `solus`. |
| Later harnesses | The same URL and header. |

Codex `mcpToolCall` items are already handled (`codex-utils.ts:752`, `codex-event-normalizer.ts:949`), and `mcpServer/elicitation/request` is already answered (`codex-backend.ts`). An MCP call is named `solus.<tool>`, the same name as a dynamic call today.

Both timeouts are above the one-hour wait of `request_secret`.

A Claude run does not get the person's claude.ai connector to Solus (`disallowedTools: ['mcp__claude_ai_Solus']`, `claude-agent.ts`). The run already has every Solus tool as `mcp__solus__*`, bound to its session. Through the connector, the same tools reach the host as an outside app with no session: a session that `solus_session_start` starts there has no parent, sends no report, and works in the home folder. Clients open an agent card only for this host's own spellings of the session tools (`orchestrationToolOf`, `session-exchange.ts`), so a call from another server stays a tool row.

### 9.1 Cards and progress without a call id

Today three outputs are attached to their own transcript row by call id: `render_artifact` (`artifact_created`), `update_work` (`work_updated`), and integration progress (`tool_progress`). After the move:

- `render_artifact` and `update_work` return the card's data in `structuredContent`. The Claude and Codex event normalizers make the card from the row's own result.
- Integration progress uses MCP progress notifications. Codex turns them into `item/mcpToolCall/progress`, which Solus already handles.
- `parentToolUseId` is deleted from `AgentToolContext`.

## 10. Outside app sign-in and UI

**OAuth on the host.** The routes follow T3 Code (`packages/contracts/src/environmentHttp.ts:683-731`):
- `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` name the host as the authorization server.
- `/.well-known/oauth-authorization-server` gives the host's endpoints.
- `/oauth/mcp/register` registers a client. The host signs the `client_id` with the app name and redirect URIs, so registration stores nothing. (T3 Code: `McpOAuth.ts:148-155`.)
- `/oauth/mcp/authorize` shows the consent page: the app name, the host, and the access level to choose (read, write, or full). It uses authorization code with PKCE. A code lives 60 seconds.
- `/oauth/mcp/token` and `/oauth/mcp/revoke`.

**How the person approves.** Approval uses one of three ways:
1. **In the Solus app.** The consent page opens a pair approval on the host (`admission/pair-approvals.ts`). The app shows it on desktop, web, and mobile, and the owner approves or denies it there. This needs no account.
2. **With a pairing code.** The owner makes a one-time code in Settings and types it on the consent page. This needs no account, and it works when the app is not open.
3. **With a Solus account.** This works only on a linked host. The consent page signs the person in through the host's existing account sign-in (plans/010). This is the only way for an organization member, who is not the host owner, to connect an app.

**Where it works.**

| Host | Apps on the same machine (Claude Code, Codex, Claude Desktop, Cursor) | Cloud apps (claude.ai, ChatGPT) |
|---|---|---|
| Not linked | Yes: `http://localhost:<port>/mcp`. OAuth accepts `localhost`. | No: they need a public `https` address. |
| Linked, with a tunnel | Yes | Yes: `https://<tunnel>/mcp` |

OAuth needs `https://` or `localhost`, so a plain `http://` LAN address cannot complete the sign-in.

**Setup.**
```sh
claude mcp add --transport http solus https://<host>/mcp
claude mcp login solus
```
Other apps use their own connector screens with the same URL.

**UI on desktop, web, and mobile.**
- Settings → Connections gets **Use Solus in other apps**, with:
  - the MCP URL and a copy button;
  - the `claude mcp add` command;
  - the connected apps, with their level and a **Revoke** button.
- A **Make pairing code** button.
- The command palette opens the same page.
- Revoke deletes the grant on the host. The next call with its token gets `401`.

## 11. Lifecycle

| Event | Result |
|---|---|
| A run starts | The run launcher sets the session token's `ActiveRun`. |
| A turn ends | `ActiveRun` is cleared. Calls are refused until the next turn. |
| The session is released, stopped, or handed to another provider | The token is dropped. A handoff gets a new one. |
| The host restarts | Session tokens are lost, and restart recovery makes new ones. Client grants are in the database, so client tokens still work. |
| A turn is stopped | `abortSignal` cancels the calls in progress. |
| A grant is revoked | Its tokens are refused at once with `401`. |
| An org member is removed from the organization | Their grants are refused, because admission checks the account principal on each call. |

## 12. Changes by area

| Area | Files |
|---|---|
| Endpoint, tokens, caller, gate | new `packages/server/src/transport/mcp/`; `transport/http.ts` |
| Tool access | `execution/agents/tools/agent-tool.ts` (`access`), every tool file, `admission/workspace-tool-authority.ts` |
| Approval | the gate, `execution/sessions/input-requests.ts` |
| Harness configuration | `claude-backend.ts`, `claude-agent.ts`, `codex-backend.ts`, `codex-utils.ts`; delete `claude-tool-adapter.ts` and the tool code in `codex-tool-adapter.ts` |
| Run binding | `execution/sessions/run-launcher.ts`, `run-lifecycle.ts` (delete `credentialScopedAgentTools`) |
| Sessions and ids | the exposed session and pull request tools, `execution/orchestration/exchange*.ts`, `prompt-dispatch.ts` (`createSession`) |
| Client sign-in and admission | new `admission/mcp-grants.ts` (grant records, tokens), the OAuth routes and consent page, a door for client tokens in `admission/doors.ts`, reuse of `admission/pair-approvals.ts` |
| Cards from results | `artifact-tools.ts`, `work-tools.ts`, the Claude and Codex event normalizers, integration progress in `integrations/` |
| UI and contracts | Settings → Connections in `packages/workspace-ui` and `apps/mobile`; the calls that list and revoke grants and make a pairing code in `packages/contracts/src/rpc.ts` |
| Docs | this plan; a user page about other apps |

## 13. Phases

1. **Access foundation.** Add `access` to every tool, fix the gaps in §5.4, delete the fallbacks in §5.3, and add the toolbox test. Harness behavior does not change.
2. **Endpoint and Claude.** Add `/mcp`, session tokens, `ActiveRun`, the gate, and approval. Move the cards to tool results (§9.1). Move Claude to HTTP. Delete the in-process server.
3. **Codex.** Move Codex to `mcp_servers` with `solus-direct`, and apply the approval rules in §6. Delete the dynamic tools.
4. **Outside apps.** Add OAuth on the host with approval in the app and by pairing code, client admission, `exposeToApps`, the `session_id` arguments, requester keys, `solus_session_start` as the person, and the UI on all three clients.
5. **Account approval.** Add approval with a Solus account on linked hosts, for organization members.
6. **Docs.** Add the user page and update `docs/` where tool behavior changed.

## 14. Tests

- **Gate:**
  - A client caller cannot list or call a tool without `exposeToApps`.
  - A read grant is refused every `write` and `destructive` tool.
  - An organization member is refused a session or work that is not shared with them.
  - A request with no token gets `401`.
  - A request with an `Origin` header gets `403`.
- **Every tool:** a test goes through the toolbox. Each tool has `access`. Each exposed tool works with no session, or gives the "pass session_id" error.
- **Session token:** a call between turns is refused. Each call uses the actor of the current turn. A dropped token is refused.
- **Approval:** a destructive call waits for the card. `plan` refuses it. `full-access` runs it. The harness does not ask a second time.
- **Codex:** a `solus-direct` call shows as the same transcript row as a `solus` call.
- **Outside session:** `solus_session_start` from a client caller runs as that person, with that person's integrations, not the host's.
- **Sign-in:** an approval in the app and a pairing code each give a token. A denied approval, an expired code, or a reused authorization code gives none. A wrong PKCE verifier is refused. A revoked grant gets `401` on its next call.
- **Cards:** `render_artifact` and `update_work` show their cards from the tool result, on Claude and on Codex.

## 15. Settled questions

1. **Call ids from the harness.** Not needed. Cards come from the tool result and progress from MCP progress notifications (§9.1). T3 Code reads no call id from `_meta`.
2. **Codex approval of Solus tools.** The host stores project approvals. The endpoint keeps per-action confirmation (§6).
3. **Hosts with no account.** They use the host's own OAuth with approval in the app or by pairing code (§10). Only cloud apps need a linked host, because they need a public `https` address.
