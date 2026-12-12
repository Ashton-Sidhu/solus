# Notifications: one path, threads, and actions

## Status

- **Status:** IMPLEMENTED, NOT ACCEPTED. Stages 1 to 5 are in source, 2026-12-10, not committed. Temporary tests passed for the rules, the storage, and the shared code. Nobody saw the result in a running app. The list below is open. This plan replaces `plans/015-notifications-hub.md`.
- **Branch:** `solus/improve-notification-ux`.
- **Clean cut.** Solus has no users. Each stage deletes the path that it replaces. No stage ends with two implementations of one concern.
- **Decisions, 2026-12-10.** Mobile is not in this plan (section 12). Notifications add no poll (stage 5).

### A person must still test this in a running app

1. **Migration.** A host with data from an earlier version starts, and its tables change (`0040` to `0043` for SQLite, `0011` and `0012` for Postgres).
2. **Inbox, desktop and web.** The two sections, the filters, the detail panel, the keys, the focus after an action, a narrow pane, light and dark mode, and the loading, empty, and unreachable states.
3. **Open.** Each subject opens at its place: a session, a work comment, a work review, an issue, a pull request on its guide or lens, an automation run, and a page of an app.
4. **Session actions.** An approval, a question, and a plan with Claude and with Codex, from the Inbox, while the session is open on a second client.
5. **Other actions.** Approve, Merge, and Update branch on a real pull request; the decision on a work review; a reply to a mention; Run again and Pause.
6. **Alerts.** Toast, sound, and system alert at each level, on macOS, Windows, Linux, and in a browser; a click on each; one alert only with two windows or two web tabs; the badge on the app icon and the favicon.
7. **Settings.** The levels and the channels reach a second client and the phone. The session alerts of the phone still come.
8. **Apps.** Deploy an app that declares a notification, use a button, resolve it, pass the limit, and do the same with a published app. See the app icon in the toast and in the system alert.
9. **Pull requests.** On a real repository: a check that fails and then passes, a conflict, a review that requests changes, a comment, a merge on the code host, and a merge in Solus. Do this with and without an agent that watches.

## 1. The problem

Before this plan, Solus had three notification paths that shared no storage, alerts, settings, or links:

| Path | Has | Does not have |
| --- | --- | --- |
| Session attention (`server/src/attention/`, `contexts/notifications/notifications.store.svelte.ts`) | Sound, toast, system alert, dock badge | An Inbox row |
| Notification hub (`data/notifications/`, `client-core/src/notifications/`, `components/notifications/`) | Durable rows and the Inbox page | Any alert. Deep links. Controls |
| App notices (six `notificationsStore.wants(...)` + `toasts.*` call sites) | A toast with a hand-written link | Storage |

The results for the person: the Inbox does not contain the sessions that wait for them, results arrive with no alert, a row opens the top of its resource, and a row has no control for its subject.

## 2. Vocabulary

Use these terms in code and text. Do not use synonyms.

- **notification** — one thread for one person about one subject.
- **subject** — the thing: a session, a pull request, a work, an issue, an automation, or an app thread.
- **subject key** — the identity of a subject as text. It has no deep fields.
- **event** — one occurrence on a subject, with a kind, typed facts, an actor, and optional plain text.
- **kind** — the type of an event, such as `session.approval_requested`.
- **needs you** — the notification has an event that asks the person for something, and no domain has resolved it.
- **resolved** — the owner domain says that the subject no longer needs the person.
- **done** — the person removed the notification from the Inbox. A new event returns it.
- **target** — the route that Open goes to. It is deep: a revision, a comment thread, a tab, a run, a request, or a page in an app.
- **action** — a control on a notification. It runs a command of the subject.
- **announcer** — the one client module that selects toast, sound, and system alert for a new event.

## 3. The model

```text
domain operation → notify() / resolve() → notifications table → notifications.changed
                                                                      ↓
client: hub client → subject module (target, headline, actions) → Inbox and announcer
                                                                      ↓
                                     action → the domain RPC of the subject → resolve()
```

Five rules:

1. Only `notify` and `resolve` write notification rows.
2. A row keeps facts, not display text. The subject `title` and the event `text` are the two exceptions. Both are plain text.
3. An action is a command of the subject. No command is kept in a row. The domain is the judge of an action.
4. The owner domain resolves. The Inbox does not guess.
5. One number, the count of notifications that need you, feeds the dock badge and the sidebar.

There is no custom context UI in this plan. A notification shows its title, its events, and its actions. Open shows the real page of the subject.

## 4. Storage: one table

Keep the table `notifications` with one row for each event. The subject key groups rows into a notification. There is no second table.

| Column | Meaning |
| --- | --- |
| `id`, `organization_id`, `user_id` | As today |
| `subject_key` | Was `resource_key`. Identity only |
| `subject` | Was `resource`. JSON. Can have deep fields for this event |
| `title` | Subject title at the time of the event. Replaces `summary` |
| `event_id` | Unique with organization and person. As today |
| `kind`, `facts`, `by`, `created_at` | As today |
| `text` | Optional plain text, 500 characters at most |
| `asks` | True when the kind asks the person for something |
| `read_at` | As today |
| `done_at` | Was `archived_at` |
| `resolved_at` | New |

Remove `summary` and `activity_id`.

Behaviour:

- **Head.** The newest row of a subject for a person is the head of the notification.
- **Inbox.** A notification is in the Inbox when its head is not done.
- **Sessions.** A maintainer decision, 2026-12-11. The asks and runs of a session are alerts only: they are not in the Inbox and do not count. Their rows stay, because the alert reads them and the session resolves them. Questions and Runs are Quiet by default, so the alert is a toast. The Inbox has no session actions.
- **Shared sessions.** A share notification is not in the Inbox, and does not count, while the session is completed or archived for that person. A share that is newer than the completion or the archive returns it. The read applies these two rules (`IN_INBOX` in `data/notifications/store.ts`), so no row changes and a session that returns to the list has its notification again.
- **Read and done.** `setRead` and `setDone` change the rows of the subject for that person, up to and including the event that the client sends. An event that the person did not see stays in the Inbox. A new row is unread and not done, so a new event returns a done notification.
- **Needs you.** True when a row has `asks` and no `resolved_at`.
- **Resolve.** `resolve(tx, organizationId, subjectKey, options?)` sets `resolved_at` on the open rows. The options can name the recipients and the kinds.
- **Prune.** On insert, delete the rows of that notification that are older than the newest 50.
- **Mute.** A list of muted subject keys in the person's settings. A muted subject gets rows but no alert. Mute is a rule of the announcer only, so the server does not read it. The control is in the detail panel.

Generate the migration with `bun run db:generate --name notifications_threads`. Stage 1 has two generated migrations, `notifications_drop` and `notifications_threads`, because `drizzle-kit` asks a question in a terminal when one migration removes and adds columns. Do not edit generated SQL. A drop and a new create of the table is acceptable. Never open, migrate, or copy the live database in `~/.solus`.

## 5. Contracts

One file, `packages/contracts/src/notifications.ts`, replaces `notification-hub.ts` and `notification-types.ts`.

- **Subjects.** A discriminated union and one `subjectKey(subject)`:
  `session { sessionId, requestId? }`, `work { workId, revisionId?, threadId? }`, `issue { issueId }`, `pull-request { pr, tab?, lensId? }`, `automation { automationId, runId?, sessionId? }`, `app { appId, slug, name, thread, route? }`.
- **Kinds.** One exhaustive record keyed by kind: the facts schema, the subject it belongs to, `asks`, the settings group, and whether the actor can be the recipient. The default alert level (`loud`, `quiet`, `none`) is on the group. This record replaces `NOTIFICATION_KINDS`, `OTHER_PERSON_KINDS`, `NOTIFIABLE_KINDS`, and `DESKTOP_BADGE_KINDS`.
- **Read contracts.** `notificationsList({ view, kinds?, cursor, limit })` with `view` one of `needs_you`, `updates`, `done`; `notificationsEvents({ id })`, which answers the notification and its events; `notificationsCount()` with `needsYou` and `unread`, each 100 at most; `notificationsSetRead({ id, read })`; `notificationsSetDone({ id, done })`; `notificationsRunAction({ id, actionId })`, which runs an action that an app declared. The topic `notifications.changed` carries the ids of new rows. Content comes only through a read, which has the access checks.

Guide and lens results are events on the pull request subject, not a separate resource.

**Settings.** One shape, `notificationSettingsSchema`, for all clients: `channels` (toast, sound, system), `levels` (one alert level for each group), and `muted` (subject keys, 500 at most). A key that is not in the shape is dropped.

## 6. Shared client code

In `packages/client-core/src/notifications/`:

- `hub-client.ts`, `merge.ts`, `sources.ts`, `server-link.ts` stay. They read notifications by view.
- `subjects/<subject>.ts`, one module for each subject, with one registry that the compiler checks:

```ts
interface SubjectModule<S> {
  target(event): NotificationTarget
  headline(event): string
  actions(notification, live: LiveOf<S> | null): NotificationAction[]
}

interface NotificationAction {
  id: string
  label: string
  primary?: true
  input?: 'text' | 'optional-text'
  confirm?: ActionConfirmation
  run(api: HostApi, text: string): Promise<void>
}
```

`LiveOf<S>` is the live state that the client gives: the permitted commands of a pull request, the command that starts a session on an issue, and whether an automation is on. The other subjects have no live state. `null` means that the client did not load it.

- `announcer.ts` with a pure `deliveryFor(kind, settings, situation)`. It shows each event one time. The situation is: Solus is in front, the person looks at the subject, the subject is muted. Loud gives a toast in front, and a sound and a system alert when Solus is not in front. Quiet gives a toast only.

`NotificationTarget` is transport-neutral. Desktop and web map it to `ResourceRoute`.

## 7. Clients

Desktop and web, in `packages/workspace-ui/src/components/notifications/`:

- The Inbox is a `ListPage` with two `ListGroup` sections, **Needs you** and **Updates**, and the list and detail panel pattern of `TasksPage` and `PrsPage`.
- A row shows the title, the headline of the newest open ask, or of the newest event when nothing is open, with its actor, the `text`, the source, the age, and a count of events. The primary action is on the row.
- The detail panel shows the header, the events (follow `tasks/task-page/TaskActivityFeed.svelte`), and all actions.
- Open goes to the target beside the list (`OpenTarget` `companion`) and marks the notification read. Return focus to the composer when the target is a session.
- A click on a row, or Enter, shows the detail panel. It marks the notification read one time for each opening. The Unread control reverses this, also while the panel stays open.
- Keys: follow the list navigation of the Tasks and Pull requests pages. The `notifications` scope has `opt+Enter` for Open, `opt+D` for Done, `opt+U` for Unread, `opt+A` for the primary action, and `opt+S` for Mute. The keys operate only when the pane of the Inbox has focus.
- An action shows a pending state. On failure it shows the error and refreshes. The notification leaves Needs you only when the domain resolves it.
- Loading, empty, error, unreachable source, and stale states stay as they are today.

Mobile is not in this plan (section 12).

## 8. Producers

| Producer | Where | Kinds | Resolves when |
| --- | --- | --- | --- |
| Sessions | A subscriber to `AttentionService` changes. `syncAttention` in `execution/sessions/session-statuses.ts` has the pending request | `session.approval_requested`, `session.question_asked`, `session.plan_ready`, `session.failed`, `session.finished` | The request no longer waits: the person answers, or the session runs again. A failed run also resolves when the person views the session |
| Session reminders | `execution/sessions/input-requests.ts` | `session.answer_requested`, an event on the session subject | With the request |
| Shares | `sharing/share-manager.ts`, `data/notifications/shared-sessions.ts` | `session.shared`, `session.unshared` | `unshared` resolves the share |
| Works | `data/works/work-reviews.ts` | `work.review_requested`, `work.review_decided` | The reviewer decides |
| Mentions | `data/activity/mentions.ts` | `mention` | — |
| Issues | `data/tasks/task-assignment.ts` | `issue.assigned` | Closed or unassigned |
| Pull requests | `prs/pull-request-events.ts`, a listener of `prIndex.onRead`, with its rules in `prs/pull-request-event-rules.ts` | `pr.assigned`, `pr.review_requested`, `pr.checks_failed`, `pr.conflicted`, `pr.ready_to_merge`, `pr.review_received`, `pr.commented`, `pr.merged`, `pr.closed` | See stage 5 |
| Guides and lenses | `notifications/review-job-results.ts` | `pr.guide_ready`, `pr.lens_ready` | — |
| Automations | `finishRun` in `data/automations/automations-store.ts` | `automation.finished` | A later run succeeds |
| Apps | `apps/app-signals.ts` | `app.signal` | An action or a signal with `resolves` |

`AttentionService` stays. It is the one owner of the live state of a session, and it feeds the session rows and the session alerts of mobile. It is not an alert source on desktop and web. Only its changes write Needs you for a session.

Each event sets `text` where it has one: the command or file of an approval, the question, the error line, the reviewer's message, the comment excerpt, the result or error line of a run.

## 9. What is deleted

| Concern | The one owner | Deleted | Stage |
| --- | --- | --- | --- |
| Record an event | `notify`, `resolve` | `recordNotification` and `recordNotificationSync` in their current shape, `removeNotificationsFor`, `summary` | 1 |
| Text, target | Subject modules | `client-core/.../presentation.ts` headline and kind groups, `components/notifications/lib/notification-actions.ts` | 1 |
| Inbox | Notification list with the detail panel | `NotificationRow.svelte` and the flat list in `NotificationsPage.svelte` | 1 |
| Guide and lens results | An event on the pull request | The `review_job` resource | 1 |
| Alert decision | The announcer | `contexts/notifications/notifications-core.ts`, `server/src/desktop-notifications-core.ts`, the 5-minute map in `apps/desktop/src/main/desktop-notifications.ts` | 3 |
| Alert channels | Called only by the announcer | The six `wants()` toast sites, the sound trigger sites, `playSound` | 3 |
| Settings | Rows made from the kind record | `SESSION_NOTIFICATION_EVENTS`, `APP_NOTICE_EVENTS`, `settings/lib/notification-settings.ts` rows, the `host_discovered` key | 3 |
| Badge | The Needs you count | `contexts/notifications/activity-badge.ts` in its current shape | 3 |
| Stores | `notification-hub.store.svelte.ts` | `notifications.store.svelte.ts` | 3 |
| App notification text | The signal declaration | `title` and `detail` of the owner's `notify` action; `desktop.notify` | 4 |
| Pull request events | `prs/pull-request-events.ts`, with the rules that `evaluateWatch` shares | `notifications/pr-observer.ts`, the table `notification_pr_observations` | 5 |

At the end, these names have no match in the repository: `wants(`, `playSound`, `payloadForAttentionEntry`, `AttentionNotificationTracker`, `BackgroundActivityTracker`, `PrObserver`, `NOTIFIABLE_KINDS`, `notificationDestination`, `summary.title`.

After stage 5 these names have a match only in this plan, except `summary.title`, which unrelated code uses for its own records.

`BackgroundSessionAnnouncer.svelte` is the screen reader announcement. It reads from the announcer.

## 10. Stages

Each stage ends with the checks of section 11 clean and with the old path of that stage deleted.

### Stage 1 — Notifications end to end with the current kinds

Server, contracts, shared client code, and the desktop and web Inbox.

1. Reshape the table and generate the migration.
2. Write `notify` and `resolve`. Move each current producer to them with typed facts, `text`, and deep subject fields: the work revision, the comment thread of a mention, the guide or lens tab, the automation run.
3. Write the contract file, the RPC methods, the record API routes, and the topic payload. Run `bun run api:generate`.
4. Write the subject modules with `target` and `headline`. `actions` returns an empty list in this stage.
5. Change the hub client to read by view. Keep the mobile `NativeNotificationHub` compiling.
6. Build the Inbox of section 7 without actions. Add the `route` parameter to the workspace `app` route so that an app target can open a page of the app.
7. Add a note at the top of `plans/015-notifications-hub.md` that this plan replaces it.

#### Stage 1 result

These points are different from the first text of this plan, or the plan did not give them:

- **Guide and lens.** `pr.guide_ready` and `pr.lens_ready` have a `status` of `ready` or `failed`, so that a failed job is not lost. The title is the last read title of the pull request, or `owner/repo#number`.
- **Automation.** `automation.finished` asks for the person only when the run failed. It resolves when a later run succeeds or the automation is deleted.
- **Apps.** Until stage 4 an app signal has no declared thread, so each occurrence is its own notification.
- **Deleted subjects.** A deleted work or a deleted draft issue resolves its open events. Its rows stay until the person presses Done or loses access.
- **Issues.** Unassigned means that the earlier first assignee is no longer an assignee. Closed means that the status category is done.
- **Session reminders.** A reminder resolves when no request of the session waits. The subscriber of stage 2 now does this, also after a host restart.
- **Pull requests.** `pr.assigned` and `pr.review_requested` did not resolve in stage 1. Stage 2 added this.
- **Targets.** A work opens at its comment thread, or with its review open when the event has a revision. A pull request opens on the guide or lens tab, but not on one lens. An automation run opens its session; a run without a session opens the automation, whose history shows the run and its error first.
- **App route.** `openApp` has a `route`. The app frame gets it as the `open-route` event that the app bridge already has.
- **Kind filter.** It finds a notification when one of its events has the kind.
- **Counts.** The sidebar shows the Needs you count. The dock badge continues to use `activity-badge.ts` until stage 3.

Answers to the questions of stage 1:

1. A notification becomes read when the person opens its detail panel. The Unread control reverses this.
2. Stage 3 owns mute. It is a rule of the announcer, with a control in the detail panel (section 4).
3. A pull request ask resolves in stage 2: `pr-observer.ts` has the earlier and the current set, so it calls `resolve` when a pull request is in neither set.

### Stage 2 — Actions and the session producer

1. Add the session kinds and the subscriber to `AttentionService` changes.
2. Add `actions` to each subject module, and the controls on the row and in the detail panel:

| Kind | Actions |
| --- | --- |
| Session approval | Approve, Approve for session, Deny (with text) |
| Session question | One for each option, or Answer (with text) |
| Plan ready | Approve plan |
| Session failed, finished | None. Open only |
| Pull request | Approve, Merge, Update branch, Generate guide |
| Work review requested | Approve, Request changes (with text) |
| Mention | Reply (with text) |
| Issue assigned | Start a session |
| Automation | Run again, Pause |

Each action calls the RPC that exists. Show an action only when the facts or the live state permit it. For a pull request, the live state is the `PullRequest` entity in `contexts/prs/` and its `viewerPermissions`.

#### Stage 2 result

These points are different from the first text of this plan, or the plan did not give them.

Session producer:

- **View.** A request that waits stays in Needs you when the person views the session, because the session is still blocked. Only `session.failed` resolves when viewed.
- **Two requests.** A session can wait for two requests. Only the ask whose request no longer waits resolves.
- **Plan ready.** It is not an entry of `AttentionService`. Old alerts, the dock badge, and mobile stay as they were until stage 3. The facts have `holdsRun`: true when the run waits for the decision.
- **Restart.** At start, an ask whose request was lost resolves. A failed run stays while its attention entry stays. A plan that does not hold the run stays.
- **Reminders.** `session.answer_requested` has the same request facts as the new kinds. The subscriber resolves it, and the separate code for reminders is deleted.
- **Child sessions.** Only a finished child writes no event. A child that waits for an approval or an answer asks the person.
- **Deleted session.** Its open asks resolve.
- **Contract.** A notification has `ask`, the newest open ask, in place of the boolean `needsYou`. The version is 4.

Actions:

- **Labels.** The actions of an approval have the labels of the host, one for each option, because Claude and Codex give different options. Deny takes a text only when the provider accepts one, and the text is optional.
- **Questions.** Answer is the primary action. A request with more than one question, an MCP form, a secret, or an action that the person does elsewhere has no action. Open only.
- **Approve plan.** Only for a plan that holds the run. For the others the host has no live plan to approve after the run ends. Open only.
- **Pull requests.** Merge and Update branch come from `mergeReadiness`, the rule of the pull request page. Merge uses the default method of the repository and asks for a confirmation, as the pull request list does. The primary action is Approve for a review request; otherwise it is Merge, then Update branch. Generate guide is never primary.
- **Live state on a row.** A row does not read from the code host. The actions of a pull request or an automation show on the row only when the client has that record. The detail panel loads it.
- **Automations.** Run again and Pause show only when the automation is on, because the host refuses a run of a paused automation.
- **Issue reply.** It has no audience. A Jira service project refuses it with an error, and the person opens the issue to select one.
- **Mention of a work.** Reply needs the comment thread. A mention in the body of a work has no thread, so it has no Reply.
- **Text.** An action with a text opens the detail panel and moves the focus to the text field. `mod+Enter` sends and `Escape` cancels.
- **Focus.** After an action the focus returns to the list, or to the detail panel when it covers the list. Start a session moves the focus to the composer.
- **Narrow pane.** A row narrower than 26rem does not show the primary action. The key and the detail panel stay.

Answers to the questions of stage 2:

1. A plan that does not hold the run keeps Open only. The server does not change.
2. Merge keeps its confirmation in the Inbox. The person is not on the pull request page, and a merge is not reversible.

### Stage 3 — The announcer and the settings

1. Add event ids to the announcer path. Write `deliveryFor` and the announcer. Wire toast, sound, system alert, and the badge to it on desktop and web.
2. Make the notification settings from the kind record: one row for each settings group, with an alert level. Keep the global channel switches.
3. Delete the stage 3 rows of section 9. The four sound-only events (work created, issue created, automation saved, agent conversation) go and are not replaced.
4. Write `docs/notifications.md` for the person who uses Solus.

#### Stage 3 result

These points are different from the first text of this plan, or the plan did not give them.

Announcer:

- **Input.** The hub client reads each added event and gives it to the announcer with its notification. An event that arrives before the first read after a connection gives no alert, so a reconnect does not give a burst. An ask that is already resolved gives no alert.
- **One time for each device.** The main window of the desktop app is the one window that alerts; the main process refuses alerts from others, and it keeps the event ids in a set. Two web tabs use a Web Lock on the event id for the sound and the system alert. Each tab in front shows its own toast.
- **Click.** A toast or a system alert carries the source id and the event id. The client reads the event, opens its target, and marks it read. A session opens in the main pane.
- **Snooze.** A finished run of a snoozed session gives no alert, as before.
- **Screen reader.** The announcer gives the text when no toast shows. A toast speaks for itself.
- **Badge.** The app icon, the favicon, and the sidebar show the Needs you count. A muted notification counts.

Settings:

- **Level.** The default level is on the group and not on the kind, because one control for each group must show the true state.
- **Groups.** There is one more group, `results`, for guides, lenses, and automations.
- **Loud.** Questions, runs, reviews, and mentions. The others are quiet. A finished run thus gets a system alert, which it did not have.
- **Toast.** The toast channel is on by default, because quiet uses only the toast.

Sites that were not from a kind:

- **Direct feedback, now a plain toast.** A teammate that the person follows leaves.
- **No kind, now a plain toast.** A lens is ready for a local change; a person loses access to a work or an issue; a Solus update is available. An update notice shows one time for each version.
- **Deleted, not replaced.** The sounds for a new work or artifact, a new issue, a saved automation, and an agent conversation.

Mobile:

- `solusAgentAlerts.ts` calls the shared `deliveryFor`. `NotificationSettings.tsx` shows the same channels and groups.
- Mute compares the session id of the attention entry. After a provider handoff the two ids can be different, and the mute then does not apply on the phone.

Answers to the questions of stage 3:

1. The three notices with no kind (a lens for a local change, lost access to a work or an issue, a Solus update) stay plain toasts. There is no new kind.
2. Runs stays loud. `deliveryFor` gives a system alert only when Solus is not in the foreground, and that is when a finished run must reach the person.

### Stage 4 — Apps

1. Add `notification` to a signal declaration: `thread`, `title`, `text`, `route`, `needsYou`, `actions` (three at most), and `resolves`. Templates use the `{{payload.x}}` syntax of `renderSignalTemplate`.
2. Check the declaration at deploy in the descriptor `superRefine`: each template field exists in the payload schema, each operation exists, and each input matches.
3. Limits: an action label is fixed text; payload text is plain text; an app reaches only its own operations and routes; Solus draws the app name and icon; alerts have a rate limit for each app.
4. The owner's `notify` action keeps on and off. Delete its `title` and `detail`. Delete `desktop.notify` and update the app author reference in `resources/plugins/solus/skills/create-app/`.

#### Stage 4 result

These points are different from the first text of this plan, or the plan did not give them.

Declaration (`appSignalNotificationSchema` in `contracts/src/apps.ts`, checks in `contracts/src/app-signal-notification.ts`):

- **Templates.** A declaration takes only `{{payload.field}}`. `{{payload}}`, `{{signal}}`, and `{{app}}` are for the prompts of the owner's actions. The check reads nested fields when the schema gives them, and it finds a `{{` with no `}}`.
- **Input.** An input value that is only one placeholder keeps its JSON type, because an operation can need a number. An input of more than 4 KB drops its action, and the delivery in Manage says so.
- **Route.** Each payload value in a route is encoded, so that a value cannot change the route.
- **Long thread.** A thread of more than 200 characters becomes its hash. A cut could join two threads.

Delivery (`apps/app-signals.ts`):

- **Default.** A signal with a `notification` has its notification on at the first deploy. A signal without one has it off until the owner turns it on. Before this stage, each signal had it on. When a later version adds a `notification`, the deploy turns it on one time; an owner who turned it off keeps it off.
- **Order.** The host writes the notification, and resolves, before the call of the app ends. Only agent work runs later. Thus "closed" cannot come before "opened".
- **Resolve.** A signal with `resolves` resolves its thread also when its own notification is off or over the limit. Off means that the owner does not see the event, not that an old ask stays.
- **Limit.** 60 events for each app in one hour (`APP_NOTIFICATIONS_PER_HOUR`). Over the limit the event is not written. The host log has one `app_notification_limit_reached` entry until the app is below the limit again, and Manage → Signals shows **Over the limit** on each occurrence.

Actions (`data/notifications/run-action.ts`, `apps/app-notification-actions.ts`):

- **Ask.** `asks: 'when_needs_you'` is beside `'when_failed'`. The facts have `needsYou`.
- **Id.** The client sends the id of the event that offers the action (the open ask, or else the newest event) and the action id. An event that is resolved, or an unknown action id, answers `unavailable`.
- **Approval.** The page of an app runs an operation as the caller `ui` with no approval step. `requiresApproval` is a rule for agents. An action uses the same path, so an operation with `requiresApproval` is permitted.
- **Resolve.** An action resolves the asks up to its own event. If the operation emits a signal that asks again, the new ask stays.
- **Published app.** A published app has its own data. The facts have `isPublished`, and the host sends the operation to the deployment. Open shows the app on the host, because a target has no public address.
- **Record API.** `POST /me/notifications/:notificationId/actions`. The Solus API of an organization has no apps, so there it always answers 409.

Display:

- **Name and icon.** The app subject has `name`, which the host writes. The headline of an event is the app name, so the row, the toast, and the system alert show it. The row, the detail panel, the toast, and the system alert show the app icon. On macOS, the system puts the icon of Solus first and the app icon at the side.
- **Actor.** An app event shows no actor. The app name is in its place.

Owner:

- **One notification for each signal.** The editor gives only on and off. A saved notification cannot be deleted, because the next deploy would turn it on again.
- **No second mute.** The person mutes one thread in the Inbox, sets the group Apps to Off, or turns the notification of a signal off.

`desktop.notify`:

- The permission `notifications`, the call, its dialog text, and the event `open-route` of the desktop window are deleted. The event `open-route` of the app frame stays, because Open uses it.
- A saved answer for the deleted permission is dropped when the file of app shortcuts is read. The other answers stay.

### Stage 5 — Pull request events, with no poll

Decision: notifications add no poll. This stage adds no timer and no request to a code host.

- **Source.** Solus already reads a pull request when a session works on its branch, a session watches it, a task links to it, or a client shows it or the review list (`PrSync` and `PrWatcher` in `server/src/prs/`). Each read goes through `prIndex.onPullRequestRead`. One subscriber there compares the read with the facts and calls `notify` or `resolve`.
- **Kinds.** Checks failed, review received, comment, conflict, ready to merge, merged or closed. Use the rules of `evaluateWatch` in `prs/pr-watch-rules.ts`; do not write a second set of rules.
- **One time only.** The event id is made from the pull request and the fact: the head commit for checks, the review id, the comment id, the end state. The unique index on the event id then prevents a second row. With this, `notifications/pr-observer.ts` and the table `notification_pr_observations` go.
- **Old facts.** The first read of a pull request must not write an event for a fact that is older than the person's interest in it. Find the mechanism in this stage.
- **Recipients.** The person whose credentials made the read, when they are the author, an assignee, or a requested reviewer. Verify this against `acting-scope.ts` in this stage.
- **Agent first.** When a session watches the pull request, the agent gets the news as it does today. The event goes under Updates, not Needs you.
- **Limit.** A pull request that Solus does not read gets no event until something reads it. A push source (a webhook from the code host) is not in this plan.

#### Stage 5 result

These points are different from the first text of this plan, or the plan did not give them.

Source:

- **One signal.** `prIndex.onRead` replaces `onPullRequestRead` and `onNeedsReviewRead`. It gives each read with its kind: one pull request, the rows of a list, the rows that need a review, the checks, or the remarks. Before this, the rows of a list, and a row of `PrSync` with the same `updatedAt`, reached no listener. A conflict and a failed check do not change `updatedAt`, so they were lost.
- **No new request.** The events use the answers of existing reads. The clocks and the interest rules of `PrSync` and `PrWatcher` did not change, and no query has a new field.
- **Viewer.** Each `PullRequest` has an optional `viewer`, the login whose credentials made the read. The GitHub adapter already had it. A question to the code host for the login could be a new request.

What each read can tell:

| Fact | Rows of a list, a task, a branch | Page of the pull request | Read of a watching agent |
| --- | --- | --- | --- |
| Assigned, review requested, conflict, merged, closed | Yes | Yes | Yes |
| Checks failed | Yes, with no names of checks | Yes | Yes |
| Ready to merge | No: the rows have no `mergeStateStatus` | Yes | No |
| Reviews and comments | No | Yes | Yes |

Old facts:

- **One state store.** Event ids are not sufficient, because an assignment has no id and no time. The table `pull_request_facts` replaces `notification_pr_observations`. It has one row for each login, repository, and person, with the last facts of 200 pull requests. A pull request with an open ask is never removed for the limit.
- **First read.** The first known value of a fact is a baseline and gives no event. This also covers a conflict that GitHub calculates only after the first read. A pull request that is less than one hour old has no baseline, so its first failure gives an event.
- **Assignment and review request.** As before: the first read of the list is the baseline, and a pull request that is not in the saved facts after that is new.

Recipient:

- **Person.** The host user of a personal host, as before. Also, the read must use the credentials of the host or the host user. A read that a guest made with their own credentials gives no event. The old observer did not check this.
- **Role.** Checks, conflict, ready, reviews, and comments are for the author. Merged and closed are for the author, an assignee, and a requested reviewer.
- **Ready.** It uses `hostCanMerge` and `viewerMayMerge`, the rules of the pull request page, which moved to `contracts/src/pull-request-merge.ts`. An author who cannot merge, and a pull request with auto-merge, get no event.
- **Own work.** A merge or a close that the person does in Solus resolves the asks and writes no event. For a stack, this applies to the pull request that the person merged from. Remarks of the person, and of an agent that uses their login, are left out, as `evaluateWatch` does.

Events:

- **Ids.** Checks: the head commit. Reviews and comments: the id on the code host. Merged and closed: the end state. An assignment, a review request, a conflict, and ready can occur again on the same commit, so their ids have the time of the earlier facts. Checks that fail, pass, and fail again on one commit give one event only.
- **Resolve.** `resolve` has `kinds`. An assignment and a review request resolve separately. A dismissed review also resolves changes requested.
- **Reviews.** One review is one event, with its inline comments. A review that is only one inline comment is a comment.
- **Agent first.** The facts have `agentWatches`. The rules `when_no_agent_watches` and `when_changes_requested` use it. The headline then ends with "an agent watches".

Clients:

- **Target.** No new `tab`. A pull request opens on its Activity tab, which has the checks, the conversation, and the review threads. The route has no place for one thread.
- **Actions.** No new action. Merge is primary for ready to merge. A conflict has no primary action: the host permits Update branch only for a branch that is behind, and a person or an agent must resolve a conflict.
- **Groups.** Reviews has `pr.review_received`. One new group, `pull_requests` ("Your pull requests", quiet), has the others. Results is for guides, lenses, and automations, and a person must be able to set their checks and their guides separately.

## 11. Checks

- `bun run --cwd packages/contracts check`, `bun run --cwd packages/client-core check`, and the server and workspace UI checks.
- `bun run api:generate`, then `bun run api:check`.
- `bun run lint:hosts`, `bun run lint:surfaces`, `bun run lint:layout`, `bun run lint:types`, and targeted `oxlint` on changed files.
- Temporary unit tests for the store (deduplication, head, read and done by subject, a new event returns a done notification, resolve, prune, access), the subject modules, and `deliveryFor`. Delete them before handoff.
- Never run `bun run build`. Do not start a dev server. Do not use live data.

## 12. Not in this plan

- **Mobile.** A maintainer decision, 2026-12-10. The mobile app gets no Inbox, no actions, and no announcer. `apps/mobile/src/features/agent-awareness/solusAgentAlerts.ts` and `apps/mobile/src/solus/NotificationSettings.tsx` stay, and the session alerts of the phone work as they do today. When a shared contract changes, mobile gets only the edit that keeps it compiling. Stage 3 moved the two files to the new settings shape and to the shared `deliveryFor`.
- Custom context UI in the Inbox (blocks, parts of a subject, an app page in the panel).
- A poll or a webhook for pull requests that Solus does not read.
- The duplicate between `executionAttention` on desktop and web and `AttentionService` on the server.
