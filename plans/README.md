# Implementation plans

## Data model — 2026-11-01

**[029 Fresh database baseline](029-fresh-database-baseline.md)** is the one data
model plan. The database is rebuilt from scratch and the existing one is wiped
(user decision, reaffirmed: no backwards compatibility, host or cloud), so 029
carries no migration, backfill, or compatibility step:
one generated baseline per engine, every table a `defineTable`. It absorbs the
first-stage consolidations (022–027), the query and storage findings (028), the
relationship and thread models (`data-model-validation/README.md`), the cloud
consolidations owned by the startup session, the creator-identity and
organization-scope rules, and the eight structural principles. Section 4.2 of
029 holds the session identity merger validation (fixture:
`data-model-validation/session-merge-fixture.ts`).

| Plan | Status |
| --- | --- |
| [022](022-remove-unused-saved-prompts.md) – [027](027-operation-receipts.md) | ABSORBED into 029 §3; kept as history, not executed on their own |
| [028 Query and storage findings](028-query-and-storage-findings.md) | ABSORBED into 029 §6–§8; its tables remain the evidence record (file:line, plans, timings) |
| [029 Fresh database baseline](029-fresh-database-baseline.md) | IMPLEMENTED on `main` (2026-11-02; not deployed; local databases must be deleted before the next start): one `0000_baseline.sql` per database, 74 → 60 tables in `solus.db` plus 3 in `metrics.db`; PostgreSQL concurrency gates and the live runtime not exercised |

Validation record: `data-model-validation/README.md` (58 thread and 74
relationship checks passed in SQLite fixtures; application integration and
PostgreSQL concurrency are open gates). Baseline of existing behaviour: 59 tests
across `browser-profiles`, `lead-sessions`, `task-snoozes`, `session-states`,
`session-pull-requests` (2026-11-01).

## Existing implementation plans

| Plan | Status | Dependencies |
| --- | --- | --- |
| [001 Owned server installation](001-owned-server-installation.md) | IMPLEMENTED — verification evidence in .solus-local/owned-server-qa | Current working-tree server update implementation (baseline, no migration required) |
| [002 Session message persistence](002-session-exchange.md) | SUPERSEDED 2026-09-23 (no table) — DESIGN PROOF — single-table schema, write-only-when-depended-on rule, SQL trace; not integrated | Existing control-plane design; no dependency on plan 001 |
| [003 Session message integration](003-session-message-integration.md) | SUPERSEDED 2026-09-23 (no table, no coordinator); stages 1–2 shipped in c3f2b044 — PLAN — four stages: fewer calls today, reliable in memory, durable messages, coordinator; decisions 1–6 need sign-off | 002 |
| [004 Shared host collaboration](004-shared-host-collaboration.md) | PLAN — revised 2026-09-29 against `bf4e8fe7` plus plans 007–009 in the working tree; decisions D1–D17 (Stop keeps the queue; prompt authors live-only for now; chats private until shared; @mentions without notifications until the notifications hub); execution plan of 17 steps in 6 stages; work not started, waits on 007–009 being committed; plan 009 §9 needs a correction (D14) | Feature plan `de142de0` P7 owns every scope/actor change it lists; plan 009; `docs/plans/workspace-and-machines.md` |
| 005 Host and organization refactor audit | SUPERSEDED by 007; file is deleted in the working tree | Historical audit; do not restore as another work queue |
| 006 Host and organization refactor | SUPERSEDED by 007; file is deleted in the working tree | Earlier model; do not restore as another implementation plan |
| [007 Server structure refactor](007-solus-api-organization-refactor.md) | IMPLEMENTED 2026-09-28 (working tree, uncommitted) — Data / Execution / Sync / Transport / admission / host / files layout, `SessionRuntime` name, boundary test with four named exceptions; behavior, schemas and contracts unchanged | Current behavior and regression baseline; no new product decisions |
| [008 Workspace HTTP API](008-workspace-http-api.md) | IMPLEMENTED 2026-09-28 in the working tree — focused SQLite/Postgres checks recorded in docs/api/validation.md; interactive client verification remains outstanding | 007 layout; current organization/resource access policy; host-owned automation exception |
| [009 Organization VMs](009-organization-vms.md) | IMPLEMENTED in the working trees 2026-09-28 (uncommitted, not deployed) — org attachment changes new work only; API admission before the provider; run authority from the person's own grant; agent tools follow the record home; one setup wizard entered at the account plane with link codes; `SOLUS_MANAGED` removed. Limits in §9 | Implemented 008 API; existing organization/link/mirror/outbox machinery; coordinated Solus and solus-cloud contracts/bootstrap |
| [010 Standard OAuth](010-standard-oauth.md) | IMPLEMENTED 2026-09-29 (uncommitted; Workers not proven) — app.solus.sh becomes an OAuth 2.1 / OpenID Connect server (Better Auth `oauth-provider`); hosts are confidential clients that act for a person by token exchange; one 5-minute access token and a rotating refresh token replace host, workspace, and runner grants and the run authority; removal ends everything. Stage 0 proves the provider first | 009 (replaces its §4 credentials, keeps its product rules); solus-cloud Better Auth 1.7.6 |
| [012 One user, one actor, and one activity record](012-user-actor-and-activity.md) | IMPLEMENTED (uncommitted, 2026-09-29) — all eight stages built; stage 8 sends session activity through the transcript mirror and serves record activity and "activity naming me" on the Solus API — one `User` with a typed `UserId` (account, local, guest); `HOST_OWNER_USER_ID` and stored `'you'` labels removed (host-login seat, minted local owner, rows moved on link); one `Attribution` for every doer; the actor resolved once per request in every domain; one host-stored activity record for sessions, tasks and works (absorbs `task_events`, feeds the notifications hub); one user chip. Eight stages; O1 decided (`local` stays) | Plan 004 working tree; plan 010 account ids; P7 decides whose actor agent and automation turns carry |
| [013 Unified cloud application](013-unified-cloud-application.md) | SOURCE IMPLEMENTED (uncommitted, 2026-10-01) for stages 1–4 with focused tests; backwards compatibility dropped (no users): no API alias, no Worker, old API deployment removed; stage 5 integration proof, packaged-image gate, and first deploy NOT done — one Node cloud application and release; local desktop/host APIs preserved; Better Auth server stays cloud-only | Current implementations of 007–010 and 012; existing live collaboration and runner delivery |
| [014 Linux sandbox host proof](014-linux-sandbox-hosts.md) | PLAN (2026-10-01) — prove a managed Solus host runs as one Cloudflare Linux sandbox using Cloudflare's auto-save pattern: 11 pass/fail checks, timings, five passing runs on different days; no migration | 009, 010; `solus-cloud/host-worker` trial |
| [015 Notifications hub v2](015-notifications-hub.md) | REPLACED by [notifications](../docs/plans/notifications.md), 2026-12-10. Before: IMPLEMENTED IN SOURCE (2026-10-03, uncommitted) — stages 1–4: one active notification table per home, typed producer calls, shared refresh across sources, existing domain actions, desktop/web page and native screen; focused tests pass on SQLite and disposable Postgres; NO visual, device, or native-compile verification; native opens no resource until 017's destinations exist | Current host/API/identity work; implements 004 D15/D16; native foundation and destinations from 017; portable review storage remains separate |
| [016 Native device previews and workflow](016-device-preview-parity.md) | PLAN (2026-10-02) — T3 parity (25 requirements) plus five approved Solus additions: control ownership, Run on device, native annotations, recording/evidence and saved test conditions; ten numbered stages plus 1A and 6A–6D; implementation not started | Current host/RPC/admission, provider adapters and pane routing; stage 0 proves helpers/transport; control ownership precedes input; product workflows precede 3D; full client and packaged proof required |
| [017 Native mobile client](017-native-mobile-client.md) | IN PROGRESS (2026-10-03, uncommitted) — `apps/mobile` on Expo SDK 57 / React Native 0.86.3: stages 0–4 source done with focused logic tests, a disposable-host socket test, and Metro bundles for iOS and Android; NO native compile or device run (no Xcode or Android SDK on this machine); `solus-mobile` client registered in the solus-cloud working tree, not deployed. Milestone one is a conversation prototype, not a replacement: stages 5–6 gate retiring the mobile web shell | Existing client-core, host and record APIs; account integration from 010/013; coordinate notifications with 015 and device previews with 016; retain Android/browser access until replacement |
| [019 Acting identity](019-acting-identity.md) | IMPLEMENTED in source (2026-10-07, uncommitted; not run on a cloud host) — every git, `gh` and provider process takes its environment from one `ActingIdentity` held in the acting scope; a member gets a clean environment whose `HOME` holds a standard `~/.gitconfig` that asks the Solus git helper first and `gh` only as a fallback, replacing `GitIdentityManager`, the `GIT_CONFIG_*` variables, askpass and the token-file hold; a missing scope is an error, never a host fallback; automations run as their creator and orchestrated children on the parent's seat; prevents mistakes, not attacks (per-member Unix users are a separate plan). Five stages; record and limits in §9 | 004 stage 3 (identity on the cloud machine); 012 actor on every request; replaces `vault/credential-scope.ts` |
| [020 Agent profile](020-agent-profile.md) | IMPLEMENTED in source (2026-10-08, uncommitted; not run against a cloud host; record in §10) — one person's instructions, skills, and MCP servers as one account document with flat entry keys; pushed from the computer when not signed in, pulled by every host with a seat when signed in with sync on; the cloud is the OAuth client and only refresher for MCP servers, a host holds an access token in memory only, and a host-local connection is uploaded once then dropped (cloud-held wins); `AgentProfileManager` sequences three appliers (files, registry skills, personal integrations); `owner_user_id` on `integration`; six stages, open items in §9 | 018 sync engine and account routes; 010 delegations with new scopes; mcp-integrations plan; cloud half in `solus-cloud/docs/plans/agent-profile.md` |
| [030 Managed policy](030-managed-policy.md) | PLAN (2026-11-02) — one `policy.json` schema for three sources: the MDM policy of a machine (file, macOS configuration profile, Windows registry value), cloud host policies an organization assigns to hosts, and one organization policy per organization; keyed by the active organization, MDM first; host keys from MDM or the host-owning organization; strict and fail closed; locks and limits enforced on the host, shown by clients; replaces plan 018 decision 7 for the named keys. Administrator docs in `docs/managed-policy.md` | 018 settings and standing; 009/010 organization attachment and delegations; solus-cloud policy tables and API |
| [033 The client keeps only its credentials](033-client-keeps-only-credentials.md) | IMPLEMENTED 2026-11-20 on `solus/integrate-host-credential-catalog` (not pushed) — the host list lives only in a database (the device host's `host_list` signed out, the account signed in; device storage on a phone or the account origin signed out); a client keeps only its credentials (token and this device's routes) and joins them in memory with the list and the account directory (`host-catalog.ts`); `solus.servers`, `solus.workspaces`, and `revoked-devices.json` are deleted, not read; the host records each paired device in `host_device` (random token, hash only; migration `0002_host_device`) and the Access tab lists them; loading and failed states on every host picker. Choices in §7 | Amends 031 D7; 029 data model |
| [034 One cloud machine kind](034-one-cloud-machine-kind.md) | BUILT 2026-11-25 on `solus/unify-cloud-machines` in `solus` and `solus-cloud` (not committed) — a machine is `personal` or `cloud`; a registration that names an organization makes a cloud machine of that one organization, made by a compute provider or run by an operator who joins it with `solus setup --link CODE --address URL`; the attachment model, `self-hosted`, and the Sprites provider are deleted; `hasManagedCompute` is the separate lifecycle fact; a mail relay and a Solus Cloud address setting make a self-hosted control plane usable. Not done: host-sent boot reports, the AWS adapter (§9) | Replaces the attachment model of 009; builds 031 D7's `kind` |
| [035 Cloud machine tools](035-cloud-machine-tools.md) | BUILT 2026-11-26, on `main` in `solus` and `solus-cloud` — agent tools to list, create, edit, start, stop, restart, delete, and join cloud machines, and organization tools, for a signed-in person; the host acts with its delegated token and Solus Cloud admits it on these routes; never on the host itself; a `cloud-machine` card when a choice is missing. sharing tools for sessions and works with a share link (§11) | 034 (its uncommitted follow-up work first) |
| [036 One set of host tools](036-host-tools.md) | BUILT 2026-11-26 — one `list_hosts` for every host; host verbs (`create_host`, `start_host`, `stop_host`, `restart_host`, `update_host`, `check_host`, `remove_host`, `delete_host`; `share_host` and `unshare_host` were removed 2026-12-06) that apply only where the action is real; `update_host` installs a release on any host and changes packages and the setup script only on a machine that Solus Cloud runs | 035 |
| [037 The turn owns the session status](037-turn-owned-session-status.md) | IMPLEMENTED 2026-11-26 on `solus/turn-owned-status` (not merged) — one `Turn` (id, stop, phase that only moves forward); each run bound to its turn, so a stopped or older run cannot reopen, end, or delete a newer turn; the status derived from facts (`deriveSessionStatus`), with no writer that names a status; replaces `docs/plans/derived-session-status.md` and `docs/plans/turn-stop.md`, which the code named but which did not exist | — |
| [038 Access is decided in the query](038-access-in-the-query.md) | BUILT 2026-12-09, on `main` in `solus` and `solus-cloud` — tokens say who calls and are checked in memory; the query of each operation decides access; events handle device sign-out and member removal; no polling; deletes the grant, delegation and session checks on each request, the host rate limit, and the idle host polls; changes plan 010 decision 4 and `docs/plans/host-account.md` | 010 |

## Refactor and feature execution order

Plan [018 Settings sync and organization policy](018-settings-sync-and-organization-policy.md)
is PLAN (2026-10-03), not implemented. It adds opt-in account preference sync,
cloud-owned organization rules, server enforcement, and Settings controls on desktop,
web, and native mobile. It depends on the current account/organization implementation
from 009, 010, 012, and 013 and the native client from 017. The user approved rules
that apply only to work in their organization. Execute its six stages in order:
contracts, cloud services, sync adapters, enforcement/migration, client UI, and release
verification. Cloud settings storage and administration belong in `~/solus-cloud`.
Section 3 classifies all 54 current host-config fields and 13 device fields, covers
server and organization settings, and defines the store split and migration order.
Task and writing defaults move to Personal; analytics splits into client and host
consent; editor and terminal choices stay on the client device.

Plan [017 Native mobile client](017-native-mobile-client.md) adds the native
client surface. It keeps the existing Solus backend and stages web cleanup
after replacement coverage. The first conversation milestone does not retire
the mobile web client. Native notification delivery remains coordinated with
015; native device previews remain owned by 016.

Plan [015 Notifications hub v2](015-notifications-hub.md) owns the personal hub
named by 004 D15/D16 and the recipient projection left for it by 012. It works
on Local hosts and independent VMs without Solus Cloud, and combines their
feeds with authorized organization homes. It adds a narrow exception to the
selected-organization view filter, not to record access. Version 2 uses list
refresh on changes and reconnect, online read/archive writes, and existing
domain actions. Preserve useful v1 producer/access work while removing its
journal and offline-sync requirements. Native hub presentation uses the source
now under `apps/mobile/`, coordinated with 017. New background push infrastructure,
notification replication, and portable review storage are separate work.

Plan [013 Unified cloud application](013-unified-cloud-application.md) has its
source for stages 1–4 in the working trees (2026-10-01, uncommitted); stage 5,
the packaged-image gate, staging, and cutover are not done (see its record). It combines the
SvelteKit/Better Auth account application and Solus record API in one Node cloud
deployment and one tested release. Desktop and standalone hosts keep their local
APIs and shared record implementation; Better Auth server code stays cloud-only.
It follows the current implementations of 007–010 and 012. It changes deployment
composition, not the feature plans' record ownership or access rules. Source work,
packaged verification, staging, and production cutover have separate gates; the
plan does not authorize a deployment.

Plan [011 Cloud coding primitives](011-cloud-coding-primitives.md) is
IMPLEMENTED (2026-09-29), not committed. It follows the local-to-cloud task's
uncommitted implementation: GitIdentityManager → full-history partial clones;
AgentProfileManager is independent. A member's token is held in a 0600 file for
each identity revision, only while it is in use; the standalone helper could not
use the member's authority. Open items are in the plan's implementation record. It replaces the review's proposed profile
revision store and comparison-time history-deepening layer. Stage tests and scope
are in the plan. Plans 004 and 009 retain their ownership decisions.

007 is done: baseline → Data modules → Execution naming and placement → Sync
and Transport → consumers, docs and regression proof. It preserved schemas,
contracts, access rules, delivery and visible behavior; its Outcome section lists
the layout and the boundary exceptions the feature plan owns.

All net-new behavior now belongs to the original saved feature plan,
**Solus Cloud — Service Model: Cloud-Owned Collaboration, Host-Owned Execution**,
work ID `de142de0-7fbf-4ed2-a7e6-4cb982a733f2`, revision 10. Its feature sequence is
P7 organization/authority/delivery and client scope → P4 publication completion →
P8 managed Insights → P9 portable reviews → P10 GitHub-entry cloud jobs. P6 host
transfer remains separate after the organization foundations.

That feature plan owns new scope/actor infrastructure shared with 004; do not
implement it twice. Plan 004's unrelated collaboration work remains valid.
Automation storage, historical Insights backfill, and temporary-worker provider
authorization remain feature decisions. None blocks the pure refactor. No
implementation completion is claimed by these documentation changes.

## API implementation plan

008 implements a small API beneath the original feature work's product model.
The generated contract in `docs/api/openapi.json` contains work CRUD, stored session
reads and Insights list/get, plus authentication and discovery. The task record
routes that 008 added were removed on 2026-11-10: GitHub and Jira own every task
([provider-owned tasks](../docs/plans/provider-owned-tasks.md)), and the links of
a task (`PUT /links`, `DELETE /links`) take a task key. Organization
context comes from verified credentials. Cursor pagination, bounded time ranges
and database query limits address scale. GitHub operations, sharing administration
and session creation remain outside this initial contract. Automation storage and
scheduling remain on the execution host.

The API can deploy independently; desktop keeps the API and execution bundled
in its current process. Cloud provider login, execution transfer and review
workers remain separate features. Deployment is not authorized by the plan's
existence, and it does not duplicate 004's scope/actor model.

## Organization VM implementation order

009 follows the implemented API: saved record context → common client/agent
record access → API-first setup and organization link transition → API-owned starts,
delivery and Insights → removal of managed routing and surface verification.
Reuse the existing API, session routes, mirrors, and outboxes.

Account-free personal VMs keep records on the VM. Organization linking changes
new work to API storage; existing personal sessions stay in place and can continue.
Personal Insights may sync under organization policy without publishing content
or registering the machine for organization execution. Cloud-created work retains
existing organization visibility. `solus setup` starts a personal server for direct pairing. An organization can enroll a fresh server with its code. As implemented, setup is entered at the
account plane (`--cloud-url`, hosted default), which names the Solus API the link
then fixes; a link code (`<ticket>@<host>`) carries the account plane, and
`--link CODE` is the unattended path (009 §9 replaces the earlier `--api-url` design).

See [Cloud machines](../docs/cloud-machines.md) for current enrollment instructions. Turnkey control-plane packaging and new
private-route enrollment remain separate. Implemented in the working trees; not
committed or deployed.
