# Provider terms compliance

Status: proposed. Covers `solus` and `solus-cloud`. Solus has no users yet, so this plan keeps no backward compatibility: no data migration, no old links, no old vault rows.

## 1. Problem

Solus lets one person's provider subscription do work for another person, and Solus Cloud moves subscription logins between machines. The published terms of Anthropic, Google, and OpenAI prohibit both.

| Provider | Rule | Source |
| --- | --- | --- |
| Anthropic | "You also may not make your Account available to anyone else." | [Consumer Terms §2](https://www.anthropic.com/legal/consumer-terms) |
| Anthropic | Developers "may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow." | [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) |
| Anthropic | A product that hosts Claude Code needs the Commercial Terms. "Each end user must authenticate with their own" credential, billed to that user. | same page, "Can customers offer Claude Code in their products?" |
| Google | §6 prohibits "(a) using entitlements or credentials (such as OAuth tokens) … outside the official Antigravity runtime" and "(c) sharing, pooling, or reselling individual entitlements across multiple users". It permits a third-party UI over ACP. | [Antigravity terms §6](https://antigravity.google/terms) |
| OpenAI | "You may not share your account credentials or make your account available to anyone else." | [Terms of Use](https://openai.com/policies/terms-of-use/) |
| OpenAI | Codex docs: treat `auth.json` like a password; "Don't expose Codex execution in untrusted or public environments." | [Codex authentication](https://learn.chatgpt.com/docs/auth) |

The current code has four violations:

1. **Guests run turns on the sharer's login.** A link role with **Prompt directly** (`drive.prompt`) lets a guest start turns. `seatFor` runs them on the seat of the person who shared the link (`packages/server/src/admission/actor.ts:101`).
2. **A person steers a turn that runs on another person's login.** `steerActiveTurn` (`packages/server/src/execution/sessions/run-launcher.ts:206`) does not compare seats. Three paths reach it: a prompt sent while the session is busy (`session-runtime.ts:740`), "promote to steer" on a queued prompt (`run-scheduler.ts:237`), and a queued prompt that goes into a query kept open by background work (`run-scheduler.ts:423`). The same gap applies to answers: a person with `drive.approve` answers questions and permissions in a turn on another person's login.
3. **Solus Cloud collects subscription logins.** The login sandbox runs the provider's sign-in, then reads `.credentials.json`, `auth.json`, or the Antigravity sign-in files (`solus-cloud/host-worker/src/login-protocol.ts:98`). `AgentLogins` writes them to the vault (`solus-cloud/src/lib/server/agent-seats/logins.ts`).
4. **Solus Cloud copies subscription logins between machines.** Seat sync writes each vault login to every cloud machine of the organization, and writes refreshed files back (`solus-cloud/host-worker/src/seat-sync.ts`, `host-seats.ts`). For Antigravity, the sandbox sets a false `SSH_CONNECTION` and `AGY_ACP_FORCE_FILE_STORAGE=1` so that the sign-in files can be exported.

## 2. Vocabulary

- **Subscription login**: a provider login that a person makes with their own Claude, ChatGPT, or Google plan through the provider's own CLI sign-in.
- **Seat**: the existing term. The login that a turn runs on (`Seat`, `seatFor`, `seatKey`).
- **Run seat**: the seat of the provider process of the active turn.
- **Relayed sign-in**: the existing flow in `seat-connect.ts`. The provider CLI runs its own login on the host. Solus shows the link to the client and sends the code back on stdin. The CLI writes the credential. No token goes through Solus.

## 3. Decisions

1. **A guest never starts or continues a turn. Each guest message goes to a person who can prompt.** A session link never holds `drive.prompt`, so it also cannot hold `drive.approve`, `drive.devices`, or `drive.apps` (they require it). A guest's composer is then in suggest mode, so the guest is never refused: their message waits as a suggestion, and the person who sends it runs it on their own seat (`suggestion-handlers.ts`). An editor link on a session is stored as the custom role with every leaf a link can hold (`LINK_ACTIONS`). The host applies the same rule to a link row that comes from the Solus API mirror.
2. **A guest has no seat for a turn.** `seatForTurn` refuses a guest actor. No normal path reaches it after decision 1; it is a guard.
3. **A turn runs on one seat.** A prompt goes into a running provider process only when the seat of its sender is the run seat. Otherwise it waits in the queue and starts a new turn on its sender's seat. This rule applies to all three steer paths.
4. **Only the person with the run seat answers the turn.** Permission, question, plan, secret, and rate-limit answers continue the turn on that login. Other members see the card but cannot answer it. *Confirm with product:* a team loses "a colleague approves my tool call". The alternative is to accept approvals (no new text) and refuse question answers (new text). This plan uses the strict rule.
5. **A subscription login stays on the machine where the person signed in.** No component reads it out, stores it centrally, or copies it to another machine. Every machine uses the relayed sign-in. This replaces decision 7 of `one-page-onboarding.md` for cloud hosts.
6. **A cloud machine keeps its logins on its own disk.** Today the seat root `/run/solus-seats` is memory, and the vault is the durable copy. With no vault copy, a login in memory is lost at each cold start. The seat root moves to `/data`, which the machine's backup restores to the same machine only. The control plane never reads or parses those files. *Confirm with providers* (§6): a hosted disk that holds a login is the "hosted sandbox" case of Anthropic's hosting conditions.
7. **The seat credential kind is removed from the vault.** Nothing reads or writes it after this change.
8. **API keys are not in scope.** An API key is the person's own credential and billing. A later plan can let the vault sync API keys to every host, as a choice for people who do not want to sign in on each machine.
9. **The Claude path through the Agent SDK stays, pending Anthropic.** Solus runs Claude through `@anthropic-ai/claude-agent-sdk` with subscription logins. Anthropic says that Agent SDK products "should use API key authentication". The same page lets a person sign in to the unmodified binary with their own plan. Solus keeps the current path on a machine the person controls, and asks Anthropic in writing (§6).

## 4. Work items

### Phase 1: host (solus). No Cloud change.

1. **Link roles.** `packages/contracts/src/shareable-actions.ts`: `linkRoleActions` (a custom role without `drive.prompt`, and so without the rows that need it) and `LINK_ACTIONS`. `share-manager.ts` `linkRole` applies them when a link is written and when a mirrored link row is applied. The share dialog shows only `LINK_ACTIONS` rows and offers a session link only **Can view** and **Custom**.
2. **Guest guard.** `SessionRuntime.seatForTurn` refuses a guest actor. `seatFor` keeps the sharer's seat for a guest's reads (usage, commands).
3. **Run seat.** `SessionRuntime.sharesRunSeat(sessionId, actor)` compares the actor's seat with the seat of the session's latest turn (`actorOfSession`; a turn for no person is the host login). `run-lifecycle.ts` now also records a turn for no person.
4. **Steer gate.** `steerActiveTurn` returns `null` when the seats differ. Then:
   - A prompt while the session is busy queues (existing fallback).
   - A prompt into a query that background work keeps open queues (`session-runtime.ts`), and `isQueuedRequestReady` holds it until that query's process exits.
   - Promote to steer throws "This turn runs on another person's login. The prompt runs after it, on yours." The prompt stays queued.
5. **Answer gate.** `respondPermission`, `respondQuestion`, and `answerSessionRequest` refuse an actor whose seat is not the run seat. A card names that person (`turnAuthor`, from `actorOfSession`, so also while background work holds the turn). On desktop, web, and mobile only that person sees the answers (`answersTurn`); a teammate sees "Only Bob can answer this" and **Remind Bob**. Remind calls `sessionRequestRemind`, which records one `session.answer_requested` notice for the author for each card and teammate. While a teammate's turn runs, the composer says it queues after that turn and sends with `queue` delivery.
6. **Docs and tests.**
   - Docs: `docs/user/sharing.md`, `.claude/skills/verify-multiplayer/features/sharing.md`, `packages/lab/scenarios/guest-roles.ts`.
   - Unit tests: a link role written with `drive.prompt` is stored without it; a guest turn is refused at `seatForTurn`; a member's prompt into another member's running turn is queued, not steered, on each of the three paths; the run seat's owner can still steer; a member who is not the run seat cannot answer a question.

### Phase 2: Cloud sign-in (solus-cloud and solus)

7. **Persistent seat root.** `solus-cloud/host-worker/image/supervisor.mjs` and `host-seats.ts`: put the seat root on `/data`. It persists across sleep and restore on the same machine.
8. **Sign in on the machine.** Cloud onboarding and Settings use the relayed sign-in against the cloud host, the same component as a local host (`AgentsStep.svelte`, `SeatConnectPanel.svelte`). A member signs in to their own seat on an organization machine (member isolation already gives each member a folder).
9. **Remove the login sandbox and seat sync** (solus-cloud): `login-protocol.ts`, `login-sandbox.ts`, `agent-seats/`, `seat-sync.ts`, the `syncSeats` binding in `host-worker/src/index.ts`, `Vault.replaceSeat`, and the `VAULT_SEAT_SIGN_IN_PATH` and `VAULT_SEATS_PATH` routes.
10. **Remove the seat contracts and clients** (solus): the `seat` credential ref, `seatDeliverySchema`, and the seat sign-in schemas in `packages/contracts/src/vault.ts`; the seat calls in `packages/client-core/src/cloud-account.ts`; `cloud-agent-seats.store.svelte.ts` and its readers (`CloudAgentsStep.svelte`, `agent-rows.ts`, `SeatsSettings.svelte`, `SettingsTabProviders.svelte`, `runtime-boot.ts`); the vault part of mobile's `agent-auth-flow.ts`. Update the comment at `session-runtime.ts:592`: a runner uses the seat on its own machine.
11. **Docs.** `docs/plans/one-page-onboarding.md` (decisions 5 and 7, §3.1), `docs/cloud-machines.md`, `docs/host-provider-sign-in.md`, the Solus Cloud vault plan.

### Phase 3: provider confirmations (business, in parallel)

See §6. Phase 2 does not wait for answers. Phase 2 removes the conduct that the terms name directly.

## 5. Onboarding

### Local hosts (desktop, a paired host, the web client of a host)

- **Agent sign-in does not change.** The Agents step already signs in the host's own CLIs with the relayed sign-in, and the login stays on the host (`one-page-onboarding.md` decision 7).
- **Sharing changes.** The share dialog no longer offers **Prompt directly** or **Approve tools and answer questions** for a link.
- **Members on a shared host** sign in to their own seat on that host. This already works.
- **Mobile** does not change. It controls hosts that are already signed in, and `HostProvidersCard` can start a sign-in on a host.

### Cloud hosts (app.solus.sh)

- **The Agents step moves after the machine is ready.** Today it signs in to the account vault, so it can run before a machine exists. After this change it signs in on the machine. To keep the wait short, the Code step (GitHub and repositories) runs while the machine starts.
- **"One sign-in for every host" ends.** Each cloud machine needs one sign-in for each provider. A second machine needs another sign-in. A person with a Mac and a cloud machine signs in twice, as today.
- **A restart keeps the login.** Item 7 is required. Without it, each cold start signs the person out.
- **Organization machines:** each member signs in on each organization machine that they use.
- **Provider plan:** a hosted cloud machine that runs Claude Code also needs the Commercial Terms with Anthropic (§6).

## 6. Provider confirmations

Ask each provider in writing:

1. **Anthropic:** (a) A local tool that runs Claude Code through the Agent SDK with the person's own subscription login on their own machine. (b) A hosted machine for one person, where that person signs in to the unmodified binary on that machine and the login stays on its disk and backup. (c) The same for an organization machine with one Linux user and one login for each member.
2. **Google:** (b) and (c) for `agy acp --login` on the machine, including file storage on a Linux machine with no keyring.
3. **OpenAI:** (b) and (c) for `codex login --device-auth` on the machine.

## 7. Verification

- Phase 1: the unit tests in item 6, then the `verify-multiplayer` sharing feature with an owner, a member, and a guest.
- Phase 2: the Lab cloud scenario (`packages/lab/scenarios/cloud/vault.ts`) changes to sign in on the machine, restart it, and confirm that the login is still there and that the vault has no `seat:*` row.

## 8. Not in scope

- API key sync through the vault (decision 8).
- OpenAI's app-level Sign in with ChatGPT.
- Re-enabling guest prompts on a session that runs on an API key.
