# Sessions in a folder with no Git

Status: proposed. Not built.

Related: `docs/plans/continue-on-another-host.md`, `docs/plans/run-on-codebases.md`,
`docs/plans/session-storage.md`.

Solus has no users yet. This plan changes the session manifest and removes its
older reader, as the continuation plan did.

## 1. Problem

Solus keeps the code state of a session as Git snapshots in the repository of
its folder (`<repository>/.git/solus`, `git/session-snapshots.ts`). A folder
with no Git has no place for them. So today:

| Case | Result |
|---|---|
| A session in a plain folder, or a chat | No turn snapshot (`git/turn-checkpoints.ts` skips a folder with no repository). No session diff and no restore of a turn. |
| Run on a host that does not have the folder, for a project with no remote | The host is not in the Run on list (`listRunOnHosts`). |
| A codebase member with no Git, on Run on or on a continuation | Warning row: "No remote to copy from. It stays on its host." |
| Continue on another host, working repository with no remote | The sync fails with `no-project-checkout` (`checkoutOf`, `execution/sessions/session-sync.ts`). |
| Continue on another host, working folder with no Git, or a chat | The manifest has no working repository. The session continues in an empty chat folder on the target. Its files stay on the source. I read this from `session-sync.ts`; I did not run it. |

The cause is one fact: the snapshot of a folder needs the folder to be a
repository.

## 2. Vocabulary

| Term | Meaning |
|---|---|
| **plain folder** | A folder with no Git. The code uses this term now. |
| **snapshot store** | The Git directory where Solus keeps the snapshots of one session folder. For a repository, it is the repository's own `.git`, as now. For a plain folder, it is a folder store. |
| **folder store** | A Git directory that Solus owns for one plain folder, in the data directory of the host. The folder gets no `.git`. The person and the agent see no repository. |

## 3. Decisions

### The snapshot store

1. **Each session folder has a snapshot store.** One function answers it,
   `snapshotStoreOf(folder)` → `{ workTree, gitDir, kind: 'repository' | 'folder' }`.
   Each snapshot Git call names the store with `GIT_DIR` and `GIT_WORK_TREE`.
   Today some calls build `join(repoRoot, '.git')`, and the others run in the
   folder and let Git find the repository. A plain folder has nothing to find.
2. **The folder store is hidden.** It is `<data dir>/folder-stores/<id>`, used
   with `--git-dir` and `--work-tree`. Solus does not run `git init` in the
   person's folder: that changes a folder that the person did not ask to
   change, and the agent then sees a repository and can commit to it.
3. **A session keeps the kind of store that it started with.** The session
   records it at its first turn. When the person initializes Git in the folder
   later, new sessions use the repository. A session that started with the
   folder store keeps it until it ends.
4. **A folder store leaves out what a repository usually ignores.** Git reads
   the `.gitignore` files of the folder also with a Git directory that is
   outside it. The store adds default excludes in its `info/exclude`:
   dependency folders, virtual environments, build output, and caches. The
   exact list is an open point (§8).
5. **Some folders get no store.** The home directory, the filesystem root, a
   projects root, and a member folder never get one. A folder whose first
   snapshot is above the limit gets none (§8). The session then runs as now,
   with no snapshots, and the conversation says why in one line. This is a
   state of the feature, not an error.
6. **On a host with member users, the server owns the store.** Only the
   server runs the snapshot Git, as now. The store is in the server's data
   directory, which no member process can open.

### What the person gets

7. **Session changes, diffs, and turn restore work in a plain folder and in a
   chat.** The diff panel shows the changes of the session. It shows no
   branch, no commit, and no pull request control. "Initialize Git" stays
   where it is.
8. **A plain folder has no worktree.** "New worktree" is not offered for it,
   as now.

### Travel between hosts

9. **The manifest names the kind of each entry.** `repositories[].kind` is
   `'repository'` or `'folder'`. The manifest goes to `schemaVersion: 4`, and
   the version 3 reader is removed.
10. **An entry that the target cannot clone travels as a bundle with its whole
    history.** This is the rule of a member with no remote now. It becomes the
    rule of every entry: the working repository with no remote, a plain folder,
    and a chat folder. `checkoutOf` loses its `entry.working` exception.
11. **The target restores an entry as what it is.** A `folder` entry becomes a
    plain folder with a folder store: `<projects folder>/<name>` at the first
    free name, or the chat folder for a chat. A repository with no remote
    becomes a repository on an unborn branch, as a member does now.
12. **The bundle limit applies.** A bundle is 200 MB at most
    (`CODE_BUNDLE_MAX_BYTES`). A larger folder fails before the transfer, with
    the size in the message and the session unchanged on its host.
13. **The row "No remote to copy from. It stays on its host." goes away on
    the paths of decisions 10 and 14.**

### Run on

14. **For a project that the target cannot clone, the home host sends it.**
    Run on copies from a remote now, and the client carries the copied files.
    A project with no remote, and a plain folder, use the continuation path
    instead: the home host makes the session with a checkpoint and no turn,
    then continues it on the target with the person's prompt as `nextPrompt`
    (`execution/sessions/session-continuations.ts`). The person does the same
    as before: choose the host, then Send.
15. **The Run on list shows each host that the home host reaches.** Such a
    row says "Copies the folder from <home host>". A host that the home host
    cannot reach is listed as unavailable with the reason. The rule that hides
    a `choose-folder` host from a run with a project is removed.
16. **A session with no turn can have a session repository.** Decision 14
    needs it: a checkpoint alone makes the first commit.
17. **Claude, Codex, and Antigravity get the same behavior.** The copy and the
    restore happen before the provider starts.

## 4. How the folder store works

A turn snapshot today, in a repository (`git/session-snapshots.ts`):

1. The session has a base: the commit that `HEAD` was at when the session
   started.
2. At the start and the end of a turn, Solus reads the changed and untracked
   paths, stages them in a temporary index (`GIT_INDEX_FILE`), and writes a
   tree. The person's own index and branch are not touched.
3. The tree gets a ref, `refs/solus/sessions/<session>/turns/<n>`, and the
   session's facts go in a sidecar file in `.git/solus/sessions/`.
4. A diff, a restore, and a bundle read those refs.

A folder store gives a plain folder the same parts:

| Part | In a repository | In a folder store |
|---|---|---|
| Git directory | `<repository>/.git` | `<data dir>/folder-stores/<id>/`, made with `git init --bare` |
| Work tree | The checkout | The plain folder, named with `GIT_WORK_TREE`. No file is written into it. |
| Base of a session | The commit at `HEAD` | A **folder commit**: at the first turn of a session, Solus commits the folder as it is to the one branch of the store. `HEAD` of the store is that commit. |
| Ignore rules | `.gitignore` files | `.gitignore` files in the folder, if there are any, and the default excludes in `info/exclude` of the store |
| Turn snapshots, sidecar, refs | As above | The same code, in the store |
| Bundle for another host | Session refs | The same, with the folder commit as the history |

Facts that follow:

- **Who sees it.** A Git command that the person or the agent runs in the
  folder says "not a git repository", as now. Only Solus names the store.
- **The id of a store** is a hash of the real path of the folder. The session
  records it. A folder that is moved or renamed gets a new store.
- **The folder commit keeps the base correct.** Without it, the base of the
  first session is the empty tree, and each file of the folder shows as a
  change of the session. Changes that the person makes between two sessions
  go into the next folder commit, so they are not changes of a session.
- **Cost.** The first folder commit reads each file one time. After that, the
  index of the store has the file times, and Git reads only changed files.
  The store holds a compressed copy of each file that is not excluded, so a
  folder of large binary files uses almost its size again. The limit of
  decision 5 is for this.
- **A repository inside the plain folder** is excluded from the store. It has
  its own `.git`, and the snapshot code handles it as a repository.
- **What Git does not keep.** Empty folders, file owners, and permission bits
  other than the executable bit do not travel. The store sets
  `core.autocrlf=false`, so file bytes do not change.
- **Two sessions in one plain folder** are told apart by their own changed
  paths, as two sessions in one checkout are now.
- **Restore on the target host.** Solus makes the folder, makes its store,
  fetches the bundle into the store, and writes the files of the checkpoint
  tree into the folder. The folder gets no `.git` there.
- **Clean-up.** A store that no session record names is deleted by the same
  sweep that cleans Solus worktrees.

## 5. Host

| File | Change |
|---|---|
| `git/snapshot-store.ts` (new) | `snapshotStoreOf`, the folder store, its excludes, and the refusals of decision 5. |
| `git/session-snapshots.ts`, `git/turn-checkpoints.ts` | Use the store. No `join(repoRoot, '.git')`. |
| `sync/sessions/session-manifest.ts`, `session-archive-writer.ts` | Manifest version 4, `kind`, capture of a plain folder and a chat folder. |
| `git/session-code-restore.ts`, `execution/sessions/session-sync.ts` | Decisions 10 and 11. |
| `execution/sessions/session-continuations.ts` | Decisions 14 and 16. |
| `execution/sessions/dispatch-codebase.ts` | Decision 13. |

## 6. Clients

- **Desktop and web.** The diff panel for a plain folder and a chat. The Run
  on list rows of decision 15 (`components/servers/lib/run-on-hosts.ts`,
  `RunOnPicker.svelte`). The one-line notice of decision 5.
- **Mobile.** The same diff, the same notice, and the Environment screen rows.
  Record the change in `apps/mobile/UPSTREAM.md`.

## 7. Order of work

1. **The snapshot store** (decisions 1 to 8). Host first, then the diff on
   each client. This step has value alone.
2. **Travel on a continuation** (decisions 9 to 13).
3. **Run on by push** (decisions 14 to 16).

Tests at each step:

- A turn in a plain folder gives a snapshot, the folder has no `.git`, and a
  restore of the turn puts the files back.
- A folder above the limit, and the home directory, get no store and the
  session still runs.
- Manifest version 4: a session in a plain folder, a chat with files, and a
  working repository with no remote each arrive on a second host with their
  files, and an edit after the last turn arrives too.
- A bundle above the limit fails before the transfer.
- Lab: Run on from host A to host B for a plain folder, where B does not have
  it. The first turn on B sees the files.

## 8. Open points

- The default excludes of a folder store, and the limit of decision 5 as a
  number of files and a number of bytes.
- Secrets. A repository usually ignores `.env` files, so they stay on their
  host. A plain folder has no ignore rules, so its `.env` files are in the
  snapshots and travel to the other host. Decide whether the default excludes
  include `.env*` and key files.
- A plain folder on the target keeps changes that the source does not get
  until the session goes back. This is the same as for a repository now.

## 9. Not in this plan

- Uploaded attachments of a conversation. They do not travel with the
  session.
- A draft attachment that was uploaded to one host, when the person then
  changes Run on. The agent on the new host gets only the file name
  (`attachmentPromptPath`, `contexts/workspace/prompt-composer.ts`).
- The cloud copy of a session (`SOLUS_SESSION_STORAGE`).
