# Solus worktrees

Solus makes two kinds of worktree for a session:

- A **worktree** of one repository, in its Git directory:
  `<project>/.git/solus/worktrees/<name>`. The folder is not part of the
  working tree, so no project needs a `.gitignore` entry for it.
- A **task folder** for a session of a project, in
  `<data dir>/solus-task-folders/<name>`. It has one worktree of each of its
  repositories, all on one branch.

## See and delete them

**Settings → Source control → Solus worktrees** lists both kinds on the
selected host on desktop and web. On mobile, go to **Settings → Worktrees**
to see the list for each selected host.

Before deleting a worktree, check for uncommitted changes and unmerged commits. An idle session can lose its working folder even though you keep the conversation.

**Delete** removes the folder and deletes the branch (`git branch -D`), in each
repository for a task folder. It asks first. The question says what is lost
and how much space it frees. When work is lost, the button says
**Delete and lose work**.

To delete more than one worktree, select the rows and choose **Delete** in
the selection bar. On desktop and web, the checkboxes appear when you hover
over or focus a row. Shift-click selects a range. Press Cmd+A or Ctrl+A
with focus on a worktree row to select all visible rows that can be deleted.
On mobile, tap a row to show the selection bar, which has **Select all**.
The confirmation shows what each deletion removes. If the host cannot delete
a worktree, the list shows the reason and the host continues with the other
selected worktrees.

- A worktree where a turn runs cannot be deleted.
- If unsaved work appears after the list loads, the host does not delete it.
  The row shows the new state, and you confirm again.
- If Git cannot read the changes of a worktree, the row says so. Solus treats
  it as unsaved work and asks before it deletes the folder.
- The default branch of a project stays, also when the worktree has it.

## Automatic cleanup

Automatic worktree cleanup is off by default. A host administrator can turn it
on or off in **Settings → Source control → Solus worktrees** on desktop and
web, or in **Settings → Environments → [host] → Host settings** on mobile.
The setting applies to one personal host. Cloud and shared hosts do not run
automatic cleanup. Turn it off to stop further removals.

Solus keeps recent or active worktrees, worktrees with an open terminal, and checkouts with local files, including ignored files. It also protects unmerged work. In a task folder, one checkout that needs to be kept can protect the entire folder.

When a worktree is due but stays because of its local files, Solus deletes only what you can install or build again, and only if Git ignores the folder:

- `node_modules` folders.
- Folders that their own tool marked as a cache with a `CACHEDIR.TAG` file, such as Cargo's `target`.

Your edits, untracked files and other ignored files, such as `.env`, stay. An ignore rule must match the folder itself: `node_modules/*` does not count. Folders that contain a Git repository stay, and so do folders that would free less than 50 MB. The session shows what was deleted. Your setup command does not run again, so reinstall or rebuild before you continue.

Automatic cleanup keeps local branches and session history. When you continue
a session whose working folder was removed, Solus can restore the checkout
from its branch. Manual deletion remains available in the worktree list.
