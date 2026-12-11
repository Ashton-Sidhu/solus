# Meta thread: a parent that tells the person about its children

A person who starts work in many sessions from one conversation must hear about
that work in that conversation. The parent session hears from each child, and
the parent's model tells the person in its own words, in an ordinary reply that
names each session with the session chip. When a session ends and its report
does not wake the parent, desktop and web show one update line at once, with no turn
of the parent's model: the session chip, then the rest of the sentence, which
the session wrote for the person: "`Mobile` finished the offline queue and
opened a pull request." The parent's model runs only when it must, so a batch of
sessions costs one turn, not one turn for each session.

## Terms

- **Parent** — a session that started other sessions with `solus_session_start`, or
  sent them a message with `solus_session_send`.
- **Child** — a session that a parent started. An **independent** child
  (`independent: true`) continues after its parent stops. It reports to nobody.
- **Update** — a report (the child's turn ended: completed, failed, or
  interrupted) or a notice (the child waits on the person: a question, a plan,
  a permission, or a rate limit). The host delivers updates to the parent's
  model as one prompt (`ParentDelivery`).
- **Relay** — the parent's reply to an update. It is in the parent's own words:
  what the child did, what the parent did about it, and what the person must
  decide, with a recommendation.
- **Batch** — the sessions that one `solus_session_start` call starts. A call that
  starts one session makes no batch.
- **Session link** — the markdown link of a session, `[title](session://ref?…)`,
  which every client shows as the session chip. Each report and notice gives it
  to the parent's model on a `Session:` line (`sessionLinkOf`).
- **Update line** — what a session tells the person when its turn ends. The
  session starts its reply with `Update: ` and the rest of a sentence that
  begins with its name (`ANSWERING_ANOTHER_SESSION`, `updateLineOf`). The
  session is told to use at most ten plain words for the one result that
  matters most. The host shows the line whole and cuts nothing.
  Desktop and web show the session chip, then that text, in the type of a reply. The
  client makes it one sentence: no leading session name, a small first letter,
  and a full stop (`tidyUpdateLine`). A parent gives each session a name of one
  to three words, so the sentence reads well (the `title` of `solus_session_start`).
- **Relay row** — a system row with `relay` that leads the parent's reply to
  updates. It draws nothing. It makes the reply a turn of its own, names the
  sessions the reply is about for the message rail, and finds their open
  questions.

## Decisions

1. **The host decides who hears, not the agent.** A session hears from each
   session it starts and each message it sends, unless the child is
   independent. The `report` field of `solus_session_start` and `solus_session_send` is
   removed, and both tools refuse it, as they refuse any field they do not
   have. The orchestrator sets `notify` with this one rule
   (`SessionOrchestrator.openSpawn` and `sendSessionTool`). An outside app has
   no session to wake: it waits with `wait_seconds` or reads the result with
   `read_session_exchange`. A delegation record has no intent: every delegated
   child reports, and a restart reports each one that it interrupted.
2. **Every child sends its whole report**, cut to the report limit
   (`clipReply`). There is no one-line form.
3. **Notices go to every child that reports.** A child that asks the person a
   question wakes its parent at once, so the parent can tell the person and
   recommend an answer. The person answers on the card. The parent answers only
   when the person gave it the answer or the decision.
4. **One status rule.** A parent shows as working while a session that reports
   to it is still open (`isWaitingForAgents`). An independent child does not
   hold it.
5. **A message up the tree is not part of the request it answers.** A child that
   messages its parent gets the reply, but its own report does not wait for that
   reply. Before, this was refused unless the agent set `report: false`.
6. **The relay wording is sent with each update** (`PARENT_PROMPT_GUIDANCE` in
   `packages/contracts/src/session-exchange.ts`), so it works the same on every
   provider. The parent names each session with its session link, copied from
   the `Session:` line, and says what the session did or that it is done. It
   uses at most three short sentences for each session, the outcome first, with
   no branch names, commit ids, test counts, or file names unless the person
   must act on them. The link has no working directory, because the parent's
   model writes it again in each reply and a client finds the session by its id.
7. **A batch reports once.** The report of a session that ended well waits
   while another session of its batch still works (`batchStillWorks`,
   `ParentDelivery.hold`). It wakes nobody. The last report of the batch wakes
   the parent with all of them in one prompt.
   - A report of a failed or stopped session does not wait, so the parent can
     start the work again while the others run.
   - A question, a plan, or a permission does not wait: it wakes the parent at
     once, as before. A card that is not a plain question (a secret, a sign-in,
     a form or a link of an MCP server, a machine) is a question too; its notice
     says what the session needs and that only the person can give it
     (`CARD_ASKS`, `SessionNotice.ask`).
   - A rate limit wakes the parent at once, with the time of the reset, so the
     parent and the person know why the work stopped. The turn resumes on its
     own. A notice that still waits in the parent's queue is withdrawn when the
     session continues. Until 2026-12-10 a rate limit woke nobody.
   - A question that does not stop the turn (a Codex async question,
     `responseMode: 'message'`) wakes nobody. The child keeps working, and the
     parent could not answer it. The exchange keeps it in `questions` while it is
     open (`SessionExchanges.questionAsked` and `questionClosed`), the client
     gets the `questions` update, and the answer or the open question goes into
     the report's outputs. `standingOf` tells the parent that the session asks
     the user a question on its card, and `mayAnswer` lets the parent answer it
     when the person gave it the answer.
   - Each prompt for the parent carries every report that waits, so each turn
     of the parent tells all the news.
   - A parent that needs one result early starts that session in a call of its
     own. The tool description and the runtime instructions say so.
   - A message with `solus_session_send` is not part of a batch: its report wakes the
     sender when it is ready.
   - A parent that stops the last session of a batch itself gets no report for
     that session. The reports that waited go then (`ParentDelivery.release`).
   - A person who stops the parent ends its wait: the reports that waited are
     not delivered (`ParentDelivery.discardHeld`).
   - The batch is not saved. A restart ends each open exchange, so every report
     that was pending goes at once then.
8. **Each prompt says if sessions still work.** After the guidance, the prompt
   has one line: "2 of your sessions still work: give a short update, and keep
   the summary for the final report", or "All your sessions are done: give the
   final report" (`formatParentPrompt`, `openSessionsOf`). The line is before
   the items, so a client that reads the prompt back takes no part of it for a
   session's reply.
9. **Desktop and web show an update line when the session ends and its report does
   not wake the parent.** The session writes it; the host adds no model call. A
   reply with no `Update:` first line shows no line.
   - The host decides (`settle`): the line shows when the report waits for its
     batch, and for an independent session, which sends no report. A report
     that wakes the parent shows no line, because the parent's reply tells the
     person at once. The report records it (`SessionReport.updateShown`, the
     head field `update_shown=1`), and the guidance tells the parent not to
     repeat the line of such a report.
   - Live: the `settled` update carries the line (`updateLine`).
     `CardIndex.showUpdateLine` adds the row. The parent's tab gets its unread mark.
   - On reload: from a report with `update_shown=1` in the parent's transcript.
     While a report still waits, and for an independent session, no row carries
     the line, so the host gives it with the exchange's progress
     (`ExchangeProgress.updateLine`). Desktop and web put such a line at the end
     of the transcript, because it is the newest news (`showWaitingLines`).
   - A line shows once for each reply (the row's id names the exchange).
   - Desktop and web: `UpdateLine.svelte`, a system row with `updateLine`. It
     moves in and shows its time on hover as a reply does, and it is a stop on
     the message rail. A line that arrives while the parent's turn runs stays
     in view when that turn folds (`isUpdateLine` in `turns.ts`). The session
     record page shows it too.
   - The session's own thread shows its reply without the `Update:` mark
     (`replyWithoutUpdateMark`, desktop and web).
   - Mobile: the child session's T3 subagent card holds its result. When history
     has only the short update, the card uses it until the full report arrives.
10. **The thread shows nothing else for an update.** The delivered prompt is in
   the parent's transcript as structured items. Each client reads it with
   `parseOrchestrationItems`, live from the `session-report` user message and
   on reload from the history row. The report itself never shows as a message.
   - Desktop and web: the relay row leads a turn of its own
     (`ConversationTurn.svelte`, `isRelayTurn`), which draws as any turn.
     Each relay row is a stop on the message rail
     ("Mobile finished", `RELAY_STATE_VERBS`). The session record page shows no row for it.
   - Mobile: a report or a notice adds no item to the thread but the update
     line. The parent's reply names the session.
   - Desktop and web: every question, plan, and approval that an open child
     waits on shows at the bottom of the parent's conversation, above the input
     bar (`ChildRequestSlot.svelte`, `childRequests`), in the same place as the
     parent's own questions. The parent's own questions come first. The slot
     shows one request at a time, oldest first, with the child's name (which
     opens the child) and "1 of n". The child's card in the transcript shows
     only a line, "Waiting for your answer" or "Asked you a question", that
     scrolls to the slot, so each request has one form to answer. A request goes
     when it is answered anywhere or when its exchange ends.
   - Mobile shows the child's status on its subagent card. The person answers
     in the child's thread.
11. **An update that a waiting tool call received is in that call's result,**
    not in a prompt. Desktop and web put the relay row where the parent's model
    read it.
    - Live: the host marks the `settled`, `awaiting_input`, or `rate_limited`
      update that ended the wait (`endedWait`), and the client adds the row
      then (`relaySourceOfUpdate`).
    - On reload: the result projection keeps the report or the notice that the
      call received (`AgentConversationResultProjection.report` and `notice`),
      and the client adds the row after the call's card.

## Cost

The parent's model runs one turn for each batch, one for each session that
fails while others work, and one for each notice. Updates that arrive while a
prompt waits merge into that prompt. A notice that is withdrawn from a waiting
prompt leaves the reports that went with it, so the parent can get one early
update then.

Known limits:

- While a report waits for its batch, a reload reads its exchange as
  `reply_queued`. The card shows the session as done from its execution, with
  no line of its reply until the parent reads the report.
- A session on another host has no record on this host, so its report has no
  session link and the parent names it in plain words. Its update line still
  shows, from its card.
- A session that runs a host older than this change writes no `Update:` line,
  so it shows none.
- A person's own message to the parent does not carry the reports that wait.
  It carries where each session stands, in one line each, with the update line
  of a session that is done (`standingOf`, added to the system prompt of a turn
  that no report started), so the parent does not contradict the thread.
- A session that fails for lack of a sign-in to its provider shows the sign-in
  notice on its card (`SeatNeededNotice`), on a host that gives the person a
  seat. On a personal host the person signs in with `/login` in a tab.
- Mobile shows the session's own reply with its `Update:` mark.

## Stored data

The `delegation_intent` column is dropped from `transcript_index` and
`session_records` (SQLite `0020_drop_delegation_intent`, Postgres
`0014_drop_delegation_intent`, now part of the Postgres baseline). The delegation of the session contract, the
runner protocol, and the Solus API schema have no `intent`.

A reader of the transcript mirror (`transcript-reads.ts`) keeps only the
correlation facts of an orchestration result, not its report or notice. Such a
reader has no relay row for a waited update, and the card of that update does
not settle. This was so before this change.

## Not in this change

- The agent tray on the composer, and its keyboard stops.
- A message from the person to one child from the parent (`@session`, or a
  reply on a tray row), and the "You → child" row that tells the parent's model.
- The tree status computed once on the host. The sidebar computes it on the
  client (`nestedStateMarks`).
