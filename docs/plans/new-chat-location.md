# A new chat is a location, not a path

Status: implemented, 2026-12-02.

## 1. Problem

A new chat has no folder until its session starts. The client stores this fact
as the placeholder `solus:new-chat` (`NEW_CHAT_DIRECTORY`) in
`FolderCheckout.path`, and `projectOf` copies it into `RunLocation.project.path`.
The type of both fields is `string`, the same as a real folder.

So every run-location answer that gives a folder (`checkoutPlace`,
`workingPlace`, `projectHome`, and `SessionEnvironment.cwd` after them) can give
the placeholder. TypeScript does not tell a reader. Each reader must remember to
check by hand. About 20 client files do. The readers that forget send the
placeholder to the host, and the host rejects it (`resolveHomePath`):

- The Servers section of the project panel sends it to `runningServersWatch`
  and `runningServersCheckoutRoots`. The watch of the host fails while a new
  chat shows in the panel.
- The Environment section sends it to `deviceProjectDetect`.

These are the `rpc_handler_error` warnings in `dev.log` each time a person opens
a new chat with the panel open.

## 2. Decision

A new chat is its own kind of checkout. It has a host and no path.

```ts
// packages/contracts/src/types.ts
export interface NewChatCheckout {
  kind: 'new-chat'
  serverId: string
}

export interface RunLocation {
  checkout: FolderCheckout | CloneCheckout | NewChatCheckout
  /** Null only for a new chat: it has no project. */
  project: Place | null
  ...
}
```

No answer can then give the placeholder as a folder. A reader that wants a
folder gets `Place | null` and the compiler makes it handle "no folder".

### Decisions

1. **One new kind, `new-chat`.** `checkout.kind === 'new-chat'` is the one mark
   of a new chat in the client model. `isNewChat(run)` in `run-location.ts`
   answers it. A started chat is a `folder` checkout in its chat folder, as
   today, and `isChat(path)` still finds it by the folder name.
2. **A new chat has no project home.** `RunLocation.project` is `null` for a new
   chat and only for a new chat. `projectHome(run)` returns `Place | null`.
   `isDispatch` is false for a new chat.
3. **The folder answers can say "none".** `checkoutPlace`, `workingPlace`, and
   `projectHome` return `Place | null`. The overloads that promise a `Place`
   for a non-null run go away. `runHost(run)` does not change: a new chat
   always has a host. `projectRoot(run)` already returns `string | null`, and
   `checkoutRoot(run)` (the repository root, else the folder) does too. Readers
   that need a host and not a folder have answers that never fail:
   `homeHost(run)` (the host the tasks are filed on: the project's, else the run
   host) and `checkoutHost(run)` (the host that holds `checkoutPlace`: for a
   clone the home host, else the run host). `isNewChat(run)` and `isChatRun(run)`
   (a new chat or a started chat) replace `isChat(checkoutPlace(run).path)`,
   which a null path would turn false without a type error.
4. **`SessionEnvironment.cwd` is `string | null`.** `environmentFor` gives
   `null` for a new chat. `runningServerFolderPaths`, the device read, and the
   Git refresh then get no folder without a check by hand.
5. **The host contract does not change.** `SessionCtx.workingDirectory` stays a
   string, and a new chat still sends `NEW_CHAT_DIRECTORY` with its first
   prompt. The host keeps its guard in `resolveHomePath`. In the client,
   `runDirectoryName(run)` is the one answer that gives the placeholder: the
   name of the run's directory in a host request, a label, or a key (`isChat`
   knows it, so a chip still reads "Chat"). It is never a folder to read from.
   `IpcContextBuilder.sessionCtx` uses it. `ctxForEnvironment(null)` is the
   run's own context.
6. **A directory name becomes a location in one place.** `folderLocation` turns
   the placeholder into a new chat, so no `FolderCheckout` ever has that path.
   An API that takes a directory name, and host data such as an automation's
   working directory, can still say "new chat" with `NEW_CHAT_DIRECTORY`
   (`createTab`, `openSessionDraft`, the project chip's `onSelect`). Client code
   that builds a new chat itself calls `newChatLocation(serverId)`.
7. **Saved state is migrated when it is read.** Tabs and session drafts in
   localStorage (`tab-persistence.ts`) can hold a `folder` checkout with the
   placeholder path. `savedLocation(location)` in `run-location.ts` turns it into
   a `new-chat` checkout. Each load path calls it once (`session-bootstrap.ts`
   for tabs, `restoreSessionDrafts` for drafts). The saved-tab schema accepts a
   `new-chat` checkout and a null project; without that, a snapshot with a new
   chat would be dropped on boot. Nothing writes the old form again.
8. **Hand checks go.** A check for `NEW_CHAT_DIRECTORY` on a run's folder in the
   client becomes dead code and is removed (`open-in-editor.svelte.ts`,
   `EnvironmentSection.svelte`, `workspace-lifecycle.store.svelte.ts`). The
   `isChat` check in `refreshEnvironment` stays: a started chat's folder has no
   Git. A check on a value that is not a run location stays: automation records
   and other host data still use the placeholder string.
9. **Stores keyed by folder take no folder.** `RepositorySetupStore` takes
   `cwd: string | null`; with null it reads and changes nothing. The Git
   section's reads (`useGitSectionReads`) do the same.

### Leaks the types found

Besides the two errors in `dev.log`, the compiler found these places that sent
the placeholder to the host or read the wrong run:

- The Git section read `gitRepositoryStatus` and watched details for it.
- A draft's slash commands asked `getPluginCommands` for it. The tab path
  already read the commands of `~` for a new chat; the draft path now does too.
- "Open terminal" from the Git actions opened a terminal in it.
- The status bar, the model catalog, and the agent picker fell back to the
  default run's folder or host when the active run was a new chat.

### Commands on a new chat

| Command | New chat |
|---|---|
| `inheritedLocation` | A new chat (from a new chat or a started chat). |
| `openFolder` | The folder location, as from any run. |
| `chooseStart`, `adoptGit`, `chooseWorktreeRepositories`, `workInStandIn`, `landClone` | No change: a new chat has no checkout. |
| `chooseCodebase`, `refuseCodebase`, `usedCodebase` | No change: a chat has no codebase. |
| `dispatchTo` | Not reachable: a new chat has no repository. Returns the location unchanged. |
| `fileTasksOn` | No change: a new chat has no project. |
| `remapHosts` | Remaps `checkout.serverId`; `project` stays null. |

## 3. Scope

- **Desktop and web:** `packages/contracts/src/types.ts`,
  `packages/workspace-ui/src/contexts/workspace/run-location.ts`, the session
  environment store, and every reader of `checkoutPlace` (about 120),
  `workingPlace` (about 30), `projectHome` (about 35), and
  `SessionEnvironment.cwd` (about 20). The compiler lists them.
- **Mobile:** no change. `apps/mobile/` does not use `RunLocation`. It maps a new
  chat in `draft-checkout.ts`, and its running-servers sheet watches only a
  started session.
- **Host:** no change. The wire form stays.
- **Not in scope:** `~` as "folder not known yet" in `FolderCheckout.path` is the
  same kind of problem. It is a separate change.

## 4. Tests

- `run-location`: a new chat has no `checkoutPlace`, `workingPlace`, or
  `projectHome`; each command in the table above gives the stated result.
- `savedLocation`: a saved `folder` checkout with the placeholder path becomes a
  `new-chat` checkout; any other location is unchanged.
- `environmentFor` of a new chat has `cwd: null`, so `runningServerFolderPaths`
  gives no path.
- `IpcContextBuilder.sessionCtx` of a new chat sends `NEW_CHAT_DIRECTORY` as the
  working directory (the host contract).
- The saved-tab schema keeps a tab of a new chat.
- The old code fails the `environmentFor` test: its `cwd` is the placeholder.
