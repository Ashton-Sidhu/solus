# Meta thread: a parent that tells the person about its children

A person who starts work in many sessions from one conversation must hear about
that work in that conversation. The parent session hears from each child, and
the parent's model tells the person in its own words. The thread reads as the
parent reporting to the person: each of its messages about a child has a subject
line, "Mobile reported back · 11:21 AM", and the parent's words follow at once. The
child never speaks in the parent's thread.

## Terms

- **Parent** — a session that started other sessions with `start_sessions`, or
  sent them a message with `send_session`.
- **Child** — a session that a parent started. An **independent** child
  (`independent: true`) continues after its parent stops. It reports to nobody.
- **Update** — a report (the child's turn ended: completed, failed, or
  interrupted) or a notice (the child waits on the person: a question, a plan,
  a permission, or a rate limit). The host delivers updates to the parent's
  model as one prompt (`ParentDelivery`).
- **Relay** — the parent's reply to an update. It is in the parent's own words:
  what the child did, what the parent did about it, and what the person must
  decide, with a recommendation.
- **Subject line** — the head of the parent's message about updates from its
  children: each child as the agent card's row shows it (`AgentLinkRow`), with
  its avatar, its name, what it did and when as the detail line ("Reported back
  · 11:21 AM", `RELAY_STATE_VERBS`), its state mark at the row's edge, and the
  chips of what it linked during the turn the update is about. The parent's
  words follow it as the parent's reply. It is a system row with `relay`.

## Decisions

1. **The host decides who hears, not the agent.** A session hears from each
   session it starts and each message it sends, unless the child is
   independent. The `report` field of `start_sessions` and `send_session` is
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
6. **The relay wording is sent with each update**: at most three short
   sentences, the outcome first, with no branch names, commit ids, test counts,
   or file names unless the person must act on them (`PARENT_PROMPT_GUIDANCE` in
   `packages/contracts/src/session-exchange.ts`), so it works the same on every
   provider. The runtime instructions say only that each child wakes the parent.
7. **The subject line needs no new host data.** The delivered prompt is in the
   parent's transcript as structured items. Each client reads it with
   `parseOrchestrationItems`, live from the `session-report` user message and
   on reload from the history row, and names each session from its card
   (`relaySourcesOf`). The report itself never shows as a message.
   - Desktop and web: `RelaySubject.svelte`. The row leads a turn of its own,
     so the parent's words are that turn's answer and stay in view when the
     turn ends (`turns.ts`). The turn's own spacing sets the entry apart. In such
     a turn the work row ("Worked for 7s") goes after the words, with no rule,
     so the subject line and the words stay one entry (`isRelayTurn`,
     `ConversationTurn.svelte`). The chips are the agent card's
     (`RelayChips`, `ArtifactChipRow`), from the same list, with only what the
     child linked during this turn (`turnArtifacts`): from when the parent sent
     the message until the exchange settled, both on the host's clock, from the
     card. A click on the row opens the session; Cmd-click opens it beside the
     conversation. Each subject line
     is a stop on the message rail ("Mobile reported back"). The session record
     page shows the line without chips.
   - Mobile: T3's info system notice, "{session} {verb}", above the parent's
     reply (`apps/mobile/UPSTREAM.md`). The phone shows no linked chips
     anywhere, so it gets none here.
8. **A subject line goes where the parent's model read the update.** An update
   that a waiting tool call received is in that call's result, not in a prompt.
   - Live: the host marks the `settled`, `awaiting_input`, or `rate_limited`
     update that ended the wait (`endedWait`), and the client adds the subject
     line then (`relaySourceOfUpdate`).
   - On reload: the result projection keeps the report or the notice that the
     call received (`AgentConversationResultProjection.report` and `notice`),
     and the client adds the subject line after the call's card.

## Cost

Each update costs one turn of the parent's model. Updates that arrive while a
prompt waits merge into that prompt. If this costs too much, a host setting can
change rule 1 (for example, wake only when all children are done or one needs
the person) with no change to the agent.

## Stored data

The `delegation_intent` column is dropped from `transcript_index` and
`session_records` (SQLite `0020_drop_delegation_intent`, Postgres
`0014_drop_delegation_intent`). The delegation of the session contract, the
runner protocol, and the Solus API schema have no `intent`.

A reader of the transcript mirror (`transcript-reads.ts`) keeps only the
correlation facts of an orchestration result, not its report or notice. Such a
reader shows no subject line for a waited update, and the card of that update does
not settle. This was so before this change.

## Not in this change

- The agent tray on the composer, and its keyboard stops.
- A message from the person to one child from the parent (`@session`, or a
  reply on a tray row), and the "You → child" row that tells the parent's model.
- The tree status computed once on the host. The sidebar computes it on the
  client (`nestedStateMarks`).
