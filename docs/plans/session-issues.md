# Session issues

A session links issues the way it links pull requests: any number of them, shown
with the session, listed by the agent tools, and removed one by one or by state.
This follows T3 Code's thread issue links (`ThreadIssueService`,
`ThreadDetailsIssueRows`, `ThreadIssueLink` in upstream `packages/contracts/src/issue.ts`).

## Decisions

1. **Many equal links.** A session has any number of issue links. All of them are
   equal. The one-owner rule goes: `transferSessionOwnership` and the partial
   unique index `resource_links_working_owner` are removed. A new `working` link
   does not remove another task's link.
2. **The first issue.** A reader that shows or uses one task (the breadcrumb, the
   sidebar chip's name, the task context of a run, a draft, the composer
   reference) reads the **first issue**: the oldest active `working` link, else
   the oldest `reference` link. T3 reads `thread.issues[0]` the same way.
3. **The edge stays.** The link is the `issue → session` edge of `resource_links`
   (relation `works-on` for role `working`, `reference` for role `referenced`).
   The task page lists the session as an attempt, as now. No new table.
4. **Explicit links only.** A person, an agent, a dispatch from a task, or an
   automation makes a link. Nothing links an issue from a branch or a pull request
   body. An unlink deletes the row; there is no tombstone.
5. **State comes from the task.** The link stores no state. The host reads the
   state and category of its copy of the task with the link. A task this host
   has no copy of has a null state.
6. **Settle.** `settleTaskSessions` (`data/tasks/task-settle.ts`) already settles a
   session when a task is done and no other unfinished task works on it. It
   stays as it is.
7. **Outputs.** What a session makes goes to each task it works on
   (`linkSessionOutput`), as a newly linked working task already takes all of
   the session's outputs (docs/plans/session-outputs.md).
8. **Order.** A link keeps the time it was made. A `referenced` link that later
   becomes `working` keeps its first time.

## Contract

- `SessionIssueLink` (`contracts/src/task-types.ts`): `issueId`, `providerId`,
  `reference?`, `title`, `url`, `state`, `category`, `role`, `source`
  (`manual` | `agent` | `system`), `linkedAt`.
- `SessionRecord.issues?: SessionIssueLink[]`, the first issue first.
- `IssueArtifact { kind: 'issue'; link: SessionIssueLink }` in the session
  artifacts list.
- Host event `session.issuesChanged { sessionId }`, emitted when a link of the
  session is made or removed, and when the state of a linked task changes.
- RPC `issuesOfSession(sessionId)`: every task of the session with its attempts,
  the first issue first. It replaces `issuesForSession`, which answered one task.

## Server reads

- `readSessionIssues` / `readIssuesOfSession`: every issue of a session, the
  first issue first. The roster (`SessionActivity.issueId`) names the first issue.
- `workingTaskOfSession`: the first task the session works on. A run's task
  context, a provider handoff, and orchestration use it: a task that only
  references a session is not its work.
- `taskIdForSession` and `issuesForSession`, which answered one owning task, are
  removed.

## Agent tools

- `link kind=issue` takes `target_id` or `target_ids`. A name is a task key, an
  issue URL, or a reference (`owner/repo#12`, `PROJ-12`) of a task this host holds.
  Linking a linked issue again does nothing.
- `unlink kind=issue` takes `target_id`, or `states` (`open`, `active`, `done`:
  the task categories) to remove every linked issue in those states.
- `list_links kind=issue` shows the reference, title, state, and who linked it.

## Surfaces

- **Desktop and web.** The project panel Git section shows "Linked issues" below
  the pull request rows (`LinkedIssueRows.svelte`, panel item `git.issues`).
  Each row states the issue as T3 Code's row does (`issueRowFacts`): state
  glyph and title, then the key (`#12`, `PROJ-12`), the tracker logo, at most
  three assignees and `+N`, and the comment count. The tooltip adds the state,
  the author, the repository or project, every assignee, the comments, and
  when it changed. The first issue shows; the rest fold under "Show N more". A
  click opens the task page beside the conversation; ⌘-click or Ctrl-click
  opens the issue on its provider. Its menu opens the issue in Solus or in the
  browser, copies its link, or unlinks it. The Git section has no "Link
  issue…" row: a link is made from the issue's own page, from the session
  menu, or from the sidebar badge. The
  session menu has an "Issues" submenu (`IssuesMenu`, the twin of
  `PullRequestsMenu`): each issue opens, opens on the web, or unlinks alone, and
  "Link issue…" adds one. The one-task items ("Open issue", "Unlink from issue",
  "Link to issue…") and their commands (`taskOfTab`, `unlinkTabFromTask`) are
  removed; `issuesOfTab` and `unlinkTabFromIssue` replace them. The tasks store keeps every task of a
  session (`tasksForSession`, the first issue first; `taskForSession` is the
  first issue). The sidebar row has an issue badge, as T3 Code's thread row
  does (`IssueChip`, the row layout item "Issues", beside the pull request
  chip): one issue shows its key without `#` (`12`, `PROJ-7`), more show `+N`
  with every issue counted, the same count as the mobile badge. Its glyph
  shows the state of all the issues together: active if any is active, else
  open if any is open, else done. A click opens the one issue's task page, or
  the issue menu when there are more; a right-click always opens the menu,
  where an issue is unlinked and another linked. The row tooltip names the
  first issue and counts the rest. A
  session is finished when it works on at least one task and every task it
  works on is done; a task that only references it does not count. The
  artifacts list, the turn chips, and the folded group totals show each issue
  (kind `issue`); an issue opens its task page.
- **Link from the issue.** The task page header has the session link
  (`issuePageSessionLink`, `TaskChromeBar`; an item of the overflow menu in
  `TaskRecordBar`). Beside a conversation that the reader may change, it is
  "Link to this session" or "Unlink from this session". Beside none, it is
  "Link to session…", which opens the session picker
  (`LinkTaskSessionDialog`, link prompt kind `task-session`): the open sessions
  that the reader may change and that the issue is not linked to. The picker
  from a session to an issue (`LinkSessionTaskDialog`) leaves out the issues
  the session has. The Sessions tab of the page counts the linked sessions.
- **Row facts in the host copy.** An issue keeps its `author` and
  `commentCount` (columns `author` and `comment_count`; migrations sqlite 0031
  and postgres 0003). GitHub gives both on each read; Jira gives the reporter
  on each read and the count only on a detail read; Linear gives the creator
  and no count. A read that does not give a value keeps the value that an
  earlier read gave.
- **Mobile.** The session row reads the host's `issues` from the session record
  (`sessionIssueKeys` in `apps/mobile/src/features/threads/threadListV2.ts`),
  and the issue badge on the session row shows. A GitHub issue goes by
  its number; another tracker's issue by its reference. A link with no URL has
  no upstream identity and is left out. The session shell reads the row again on
  `session.issuesChanged`. No custom mobile UI.
