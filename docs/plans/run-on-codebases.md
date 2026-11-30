# Run on with a codebase

Status: built.

## 1. Problem

Run on copied one repository. When the project of the run is a member of a
codebase, the other members stayed on their host. The agent on the new host saw
them under "On other hosts" and had to start a session there to change them.

A person who sends work to a different host expects the work to be there. The
person must not configure anything for this.

## 2. Decisions

1. **Run on copies the codebase.** When the project of the run is a member of
   a codebase, a Run on send copies each Git member with a remote that the
   target host does not have. This applies when the host has no copy of the
   working repository (the send copies it too), and when it has one (the run
   works in that folder, and only the other members are copied). The person
   does nothing more than before: choose the host, then Send. The Run on list
   shows no note about it.
2. **The send names the members.** `SessionCtx.repository` is the working
   repository, when the host must copy it. `SessionCtx.codebaseMembers` lists
   the other members, each with its name and its `DispatchRepository`, or
   `null` when it has no remote. The client reads the members from the
   project's home host at Send (`dispatchCodebase` in
   `components/servers/run-on.ts`), on the first send of the session: a send
   with a repository to copy, or a send into a folder on a different host
   while the session has no agent thread. A retry of that send carries them
   again; a later turn does not. One credential clones every repository. A
   submodule is not listed: it follows its parent. On the host the members
   are `SessionRunRequest.codebaseCopy`.
3. **A member the host has already is not copied.** When the codebase has a
   root on this host whose repository is the same, the host uses it, and its
   row says "on this host". A copy in the projects folder of the person is
   used as before (`prepareDispatchCheckout`).
4. **The host adds its copies to the codebase.** After the copies, the host
   adds a root for each new copy, with the member's name, and for the folder
   that the run works in, to its copy of the codebase record, with a newer
   `updatedAt`. The newest record wins on every
   host and client. A second send to the same host copies nothing.
5. **The working repository must succeed. The others may fail.** A copy of the
   working repository that fails stops the setup, as before. A copy of a
   different member that fails gets a warning on its row, and the session
   starts. The agent sees that member under "On other hosts". The card stays
   open because it has a warning.
6. **A folder with no remote stays.** Run on copies from a remote: the two hosts
   never talk to each other. A folder with no Git, and a repository with no
   remote, get a warning row: "No remote to copy from. It stays on its host."
7. **The worktree follows the codebase.** With **New worktree**, the host makes
   a task folder of the members that it has now, as for a codebase on one host
   (`git/task-folders.ts`). With **This checkout**, each member works in its
   copy.
8. **Copied files apply to each member.** The client reads the
   `.worktreeinclude` files of each member from its own checkout and puts them
   on that member's repository. The limits stay: 1 MB for one file, 4 MB for
   all files of one send. The working repository's files come first
   (`fitCopiedFiles`).
9. **One dialog configures the copied files of the codebase.** **Configure
   copied files…** in the Run on list opens the dialog with one section for
   each repository that Run on copies. Each section edits the
   `.worktreeinclude` of its own repository. A project with no codebase gets
   the dialog as before. Settings → Codebases → a codebase has **Copied
   files…** for each host that has a repository to copy.

## 3. The setup card

The `repository` step is "Copying codebase" when the send has members, on the
client's card from Send and on the host's card. A send into a folder that the
host has shows the step only when a member needs a copy; when the host has
every member, the send shows no setup card. The repository that the run works
in is then not a row: it was not copied. Each repository is a sub-step
(`DispatchCodebaseCopy` in `execution/sessions/dispatch-codebase.ts`, drawn by
`SetupBranches` on desktop and web and by `ConversationCard` on mobile):

| State | Row |
|---|---|
| `active` | The name, the working dots, and the elapsed time |
| `done` | The name and the time that the copy took |
| `skipped` | The name and "on this host" |
| `warning` | The name and the reason: no remote, or the copy failed |
| `error` | Only for the working repository: the name, the reason, and the output |

## 4. Surfaces

- Desktop and web: the Run on list, the setup card, the copied files dialog,
  and Settings → Codebases.
- Mobile: the setup card draws the sub-steps. Mobile has no Run on list and
  sends no copied files, as before.
- Claude and Codex: the copy happens before the provider starts, so both get
  the same behavior.

## 5. Not built

- A copy of a folder that has no remote. It needs a transfer of files through
  the client, as copied files do, without the 4 MB limit of one send.
- The copy of members when a started session syncs to a host that has no
  checkout (`session-sync.ts`). Only a Run on send copies the codebase.
