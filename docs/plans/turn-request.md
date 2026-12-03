# One turn request

Status: built (December 2026). Steps 1–4 are built on the host; step 5 (decision 8) is built on the host, desktop and web, and mobile. §8 says where the build differs from §3.

## 1. Problem

A turn has three facts about people, and Solus keeps them in one place or in text:

- **Author:** the person who asked for the turn. It is their turn: a card the agent raises waits on them.
- **Suggested by:** the person whose words the turn is, when someone else asked for it (a guest's suggestion).
- **Runs as:** the person whose provider login and organization authority the turn uses.

For a typed prompt, one person is all three, so the code never had to tell them apart. Session sharing (`docs/user/sharing.md`) made them different:

| Turn | Author | Suggested by | Runs as |
|---|---|---|---|
| A member prompts their own session | member | — | member |
| A guest prompts with "Prompt directly" | guest | — | the person who shared the link (`turn-organization.ts`, `accountActedFor`) |
| Someone sends a guest's suggestion | the person who pressed Send | guest | the person who pressed Send |
| An automation, a wake, an agent report | — (`sender` on `PromptOptions`) | — | the host |

Today `SessionRunRequest.actor` means both "who asked" and "whose login the turn runs on". The suggestion Send (`suggestion-handlers.ts`) calls `server.handle('prompt', …)` again as the person who pressed Send, so the turn gets every rule written for a typed prompt. In December 2026 this caused these faults (all fixed by patches):

1. The host did not send the user message to the client that pressed Send (`run-launcher.ts`, `except: sourceClientId`). That client had composed nothing, so its view joined two replies into one. Patch: the Send path sets a random `clientPromptId`.
2. The guest's message showed the sender's name, and every client showed the text prefix "Message from guest X, sent by Y:". Patch: `PromptOptions.suggestedBy` and `displayPrompt` with the guest's words.
3. On reload, the host finds the sender record by a hash of the prompt text (`prompt-senders.ts`), then builds the prefix again to remove it (`withoutSuggestionPrefix`).

Two faults are still open:

4. A queue edit (`session-request-queue.ts`) finds the old shown text inside the agent's prompt with `lastIndexOf` and replaces it there. It works for a suggestion only because the guest's words are at the end.
5. When someone edits a queued suggestion, the transcript and the agent still name the guest, but some of the words are now the editor's.

## 2. Vocabulary

- **Turn request:** everything one turn needs to start, made once by its entry point.
- **Entry point:** a place that starts turns: the `prompt` RPC, the suggestion Send, the queue drain, a steer, restart recovery, a wake, an automation, an agent report.
- **Author**, **suggested by**, **runs as:** as in §1. These are the wire's names too (`user_message.author`, `user_message.suggestedBy`). Do not use "actor" for author or suggested by.
- **Shown text:** the words people read in the transcript.
- **Agent text:** the words the provider receives. It is built from the request, never stored apart from it.

## 3. Decisions

1. **One shape.** Every entry point builds a `TurnRequest` and calls `runTurn(request)`. No entry point calls the `prompt` RPC again.

   ```ts
   interface TurnRequest {
     turnId: string                   // always set; the client's clientPromptId when it sent one
     shown: { text: string; files: TurnFile[] }
     people: {
       author: User | null            // who asked; null for the host's own turns (automation, wake, report)
       suggestedBy?: User             // whose words, only when not the author's
       runsAs: Actor                  // login, seat, and organization authority
     }
     origin: 'composer' | 'suggestion' | 'queue' | 'steer' | 'restart' | 'wake' | 'automation' | 'agent'
     // the run fields that SessionRunRequest has today: target, model, exchanges, delegation, …
   }
   ```

2. **The access check runs once, at the entry point.** The `prompt` RPC checks `drive.prompt` for the caller. The suggestion Send checks `drive.prompt` for the person who pressed Send; `drive.propose` was checked when the guest made the suggestion. The organization and login checks (`turn-organization.ts`) use `people.runsAs` only.
3. **People are data.** The `prompt` RPC sets `author` to the caller and never accepts `suggestedBy` or a different author from the client. Only the suggestion Send sets `suggestedBy`. This closes the case where a person who may prompt sends a message marked as a guest's.
4. **One function writes the agent text:** `agentTextOf(request)`. It adds the attribution line for a turn with `suggestedBy` and the attached file lines. Nothing else builds or parses that text.
5. **Every client gets every user message.** The host publishes `user_message` with the shown text and the people to all watchers. On the wire the turn id is `clientPromptId`, and the host always sets it (the client's own id when it sent one). A client that showed its own copy swaps it by that id. The rule `except: sourceClientId` and the legacy path for a sender with no prompt id go away. The random-id patch in `suggestion-handlers.ts` goes away.
6. **The queue keeps the whole request.** A queue edit changes `shown.text` and the agent text is built again. A queued prompt's snapshot (`QueuedPromptSnapshot`) and its `prompt_queued` event carry `suggestedBy`, so the list shows the guest's name before the turn runs. A queued suggestion cannot be edited, only removed (§4).
7. **The turn record holds what people see.** The host stores `{ turnId, shown, people, agentTextHash }`. Reload takes the shown text and the people from the record. It still finds the provider's row by `agentTextHash`, because the provider owns that row and it cannot hold a `turnId`; the match is exact because only `agentTextOf` writes that text.
8. **Clients start a turn at `turn_started`,** not at a user message. A client that missed a user message shows a gap, not two replies joined into one. This applies to the desktop and web reducer and to the mobile reducer (`transcript-model.ts`). Built: see §8.

## 4. Decided: a queued suggestion is not edited

Whose words are they after someone edits a queued suggestion? Options were: (a) the editor's, and the guest is not named; (b) the guest's, with "edited by"; (c) a suggestion cannot be edited in the queue, only removed.

Decision (December 2026): **(c)**. It is the smallest model, and a suggestion's words stay the guest's. The host refuses `editQueuedPrompt` on a queued prompt with `suggestedBy`, and clients show no Edit on it.

## 5. Order of work

Each step ships alone, with its tests.

1. **Send to all (decision 5).** `run-launcher.ts` and `session-runtime.ts` publish to every client. Both reducers already remove a duplicate by `clientPromptId`; add a test for each. Remove the random id from the suggestion Send.
2. **`TurnRequest` and the three roles (decisions 1–4).** Split `actor` into `people.author`, `people.suggestedBy`, and `people.runsAs`. The suggestion Send calls `runTurn` directly. `agentTextOf` replaces `suggestionPrompt` and the file lines in `suggestion-handlers.ts`.
3. **The queue (decision 6, and §4).** Replace the `lastIndexOf` edit.
4. **The turn record (decision 7).** Replace `withoutSuggestionPrefix`. Check that the record goes with the session to another host (`docs/plans/continue-on-another-host.md`) and into the cloud copy.
5. **Turn boundaries in clients (decision 8).** Desktop and web, then mobile. Built.

## 6. Verification

- Unit tests at the layer of each change: `suggestion-send-echo.test.ts`, `suggestion-attribution.test.ts`, `prompt-senders.test.ts`, and new tests for `agentTextOf` and the queue edit.
- The Lab scenario `guest-roles` (`.claude/skills/verify-multiplayer/features/sharing.md`) already proves, from each person's side: the guest's words and name reach the guest; the sender's own client gets the message; the agent gets the attribution line; a guest's image on a suggestion opens for the guest and nothing outside the session does. Add: a guest's direct prompt runs as the person who shared the link and is named as the guest's; a suggestion sent while a turn runs (a steer) and one served from the queue show the guest's name; a client cannot set `suggestedBy`; a queued suggestion cannot be edited.
- Not covered by the Lab: the screens, mobile, and the cloud copy of a session with a suggestion. Add a cloud-mode check for the last one.

## 7. Not in scope

- The provider's own transcript format. Solus cannot write a `turnId` into it (decision 7).
- Who may do what on a shared session. The custom roles and their leaves do not change.

## 8. Notes on the host build

What the host does differs from §3 in these places, and why:

- **No new `TurnRequest` type (decisions 1, 2).** `SessionRunRequest` and `SessionRuntime.runTurn` are the one turn request and the one call. The `prompt` RPC and the suggestion Send share `startPromptTurn` (`session-handlers.ts`): watch, admission, policy, and dispatch. Each entry point checks access first. There is no `origin` field; `promptSource`, `via`, and `sender` already say where a turn came from.
- **`actor` is not split (decision 1).** In every entry point today the author is `actor.user`, so a separate `author` field would only have to stay equal to it. `actor` is "who asked, and the authority the turn runs as": `turn-organization.ts` and `seatFor` derive the sharer from a guest's principal. `suggestedBy` stays on `PromptOptions`, so it moves with the queue, the restart receipt, and a steer without new code. Only the host's suggestion Send sets it; the `prompt` and `retry` RPCs drop what a client sends.
- **`agentTextOf` (decision 4)** is in `execution/sessions/agent-text.ts`. It writes the files block, other blocks before the words, the attribution line, the words, and the references. A queue edit reads those parts back once from where a composer puts them (`turnTextOf`) and writes them again with the new words. When the words are not whole blocks of the prompt, `turnTextOf` gives no parts and the host refuses the edit ("Remove it and send it again"); a change of model alone still applies. Before, it built the text from the words alone and dropped the rest of the prompt with no warning.
- **Later: clients send the parts.** `turnTextOf` reads the agent text apart because each client builds it whole (desktop and web `prompt-dispatch.ts` and `pr-review-actions.ts`, mobile `conversation-controller.ts`). When the composer's prompt building is next reworked, the clients send structured content (the words, the references, the files), and the host builds every agent text with `agentTextOf` and the shared functions in `@solus/contracts/injected-context`. `turnTextOf` then stays only for clients that send the whole text, until none are left. Not done now: it changes all three clients and the contract, and only a queue edit needs the parts.
- **Turn id (decision 5).** `admitRun` gives a request with no `clientPromptId` one, once, so a queued, steered, or retried copy keeps it. A restart continuation keeps its own `restart:<runId>` id, which recovery needs to find it.
- **The turn record (decision 7)** is the `prompt_sent` activity: `turnId`, `promptHash` (the agent text without its attached-file lines, so records kept before still match), `by` (the author), `suggestedBy`, and `shown`. `shown` is kept only for a suggestion: the provider's row of a typed prompt already holds its words, and a reload reads its file and reference chips from that row.
- **The cloud copy.** The transcript mirror sends rows that already carry `author` and `suggestedBy`; the Solus API's read now keeps them, and the host's owner is named by their account there.
- **Not done: another host.** A session that continues on another host takes its provider files and code (`session-manifest.ts`), not its activity. On that host a reload shows no author, and a suggestion's row shows the line that names the guest. The activity must travel in the session repository for this to change.
- **The Lab's mock agent steers** only a prompt that holds `__MOCK_STEER__`; for any other it answers as a turn that just ended, so the input waits in the queue.
- **`turn_started` (decision 8)** is `{ type: 'turn_started'; turnId; startedAt }`. `Turns.begin` sends it to every watcher, so every turn that settles started with one, under the same id. The id is the turn's own id: for a launched turn that is its `clientPromptId` (the `user_message` and the `turn_settled` carry the same id), and for a turn the agent wakes into, a new id. A launched turn's `turn_started` is the first event of its turn log, before its setup and its user message, so a client that joins mid-turn gets it at the head of the replay (`replaySetup` sends it before the prompt). The host flushes buffered prose before it. A prompt into a settled turn whose query is still open (`steerActiveTurn`, `startsTurn`) sends its user message first: the host opens that turn only when the provider reports work, so `turn_started` comes after the message. A client reads `turn_started` only as "the next prose is a new reply", so the order does not matter there.
- **Clients.** Desktop and web: the reducer keeps one flag per session (`turnStarts`); the next prose starts a new message, and a whole `assistant_message` or a `task_complete` result is not taken for the turn before's text. It does not open a new transcript turn: `buildTurns` opens one only at a user, divider, or relay row, so a turn with no user row shows its reply as a second message under the turn before. Mobile: `turn_started` ends the stream and resets `proseSinceUser` and `lastResponseId`. A host from before this change sends no `turn_started`; the clients then work as before.
- **Reload** is not changed. The providers write one row for each text block, and neither client joins two assistant rows on load, so two replies with no user row between them stay two messages.
- **Not done: a late `turn_settled` on mobile.** Mobile ends its stream at `turn_settled` too. When a queued turn takes over, the host can send the turn before's `turn_settled` after the new turn's `turn_started` (the Lab and `turn-started.test.ts` see it before the new user message, so before any prose). If it ever comes after the new turn's first prose, mobile would split that reply in two. It never joins two turns.
