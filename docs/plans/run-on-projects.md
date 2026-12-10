# Run on with a project

Status: built.

## 1. Problem

Run on copied one repository. When the folder of the run is a member of a
project, the other members stayed on their host. The agent on the new host saw
them under "On other hosts" and had to start a session there to change them.

A person who sends work to a different host expects the work to be there. The
person must not configure anything for this.

## 2. Decisions

1. **Run on copies the project.** When the folder of the run is a member of
   a project, a Run on send copies each Git member with a remote that the
   target host does not have. This applies when the host has no copy of the
   working repository (the send copies it too), and when it has one (the run
   works in that folder, and only the other members are copied). The person
   does nothing more than before: choose the host, then Send. The Run on list
   shows no note about it.
2. **The send names the members.** `SessionCtx.repository` is the working
   repository, when the host must copy it. `SessionCtx.projectMemberFolders` lists
   the other members, each with its name and its `DispatchRepository`, or
   `null` when it has no remote. The client reads the members from the
   project's home host at Send (`dispatchProject` in
   `components/servers/run-on.ts`), on the first send of the session: a send
   with a repository to copy, or a send into a folder on a different host
   while the session has no agent thread. A retry of that send carries them
   again; a later turn does not. One credential clones every repository. A
   submodule is not listed: it follows its parent. On the host the members
   are `SessionRunRequest.projectCopy`.
3. **A member the host has already is not copied.** When the project has a
   checkout of the same repository on this host, the host uses it, and its
   row says "on this host". A copy in the projects folder of the person is
   used as before (`prepareDispatchCheckout`).
4. **Run on adds no folder to the project.** The project names each repository
   one time (`projects.md` decision 12). After the copies, the host saves where
   its new copies are (`DispatchProjectCopy.saveCheckouts`). It saves one
   checkout for each repository, and no path for a folder with no remote. A
   second send to the same host copies nothing. A container has no repository
   of its own: Run on copies the repositories in it, and the project then names
   them.

   This replaces the first rule, in which the host added a root for each copy.
   That rule made the project longer with each new host: one repository on
   three hosts was three folders.
5. **The working repository must succeed. The others may fail.** A copy of the
   working repository that fails stops the setup, as before. A copy of a
   different member that fails gets a warning on its row, and the session
   starts. The agent sees that member under "Not on this host". The card stays
   open because it has a warning.
6. **A folder with no remote stays.** Run on copies from a remote: the two hosts
   never talk to each other. A folder with no Git, and a repository with no
   remote, get a warning row: "No remote to copy from. It stays on its host."
7. **The worktree follows the project.** With **New worktree**, the host makes
   a task folder of the members that it has now, as for a project on one host
   (`git/task-folders.ts`). With **This checkout**, each member works in its
   copy.
8. **Copied files apply to each member.** The client reads the
   `.worktreeinclude` files of each member from its own checkout and puts them
   on that member's repository. The limits stay: 1 MB for one file, 4 MB for
   all files of one send. The working repository's files come first
   (`fitCopiedFiles`).
9. **One dialog configures the copied files of the project.** **Configure
   copied files…** in the Run on list opens the dialog with one section for
   each repository that Run on copies. Each section edits the
   `.worktreeinclude` of its own repository. A folder with no project gets
   the dialog as before. Settings → Projects → a project has **Copied
   files…** for each host that has a repository to copy.

## 3. The setup card

The `repository` step is "Copying project" when the send has members, on the
client's card from Send and on the host's card. A send into a folder that the
host has shows the step only when a member needs a copy; when the host has
every member, the send shows no setup card. The repository that the run works
in is then not a row: it was not copied. Each repository is a sub-step
(`DispatchProjectCopy` in `execution/sessions/dispatch-project.ts`, drawn by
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
  and Settings → Projects.
- Mobile: the setup card draws the sub-steps. Mobile has no Run on list and
  sends no copied files, as before.
- Claude and Codex: the copy happens before the provider starts, so both get
  the same behavior.

## 5. Not built

- A copy of a folder that has no remote. It needs a transfer of files through
  the client, as copied files do, without the 4 MB limit of one send.
- The copy of members when a started session syncs to a host that has no
  checkout (`session-sync.ts`). Only a Run on send copies the project.
