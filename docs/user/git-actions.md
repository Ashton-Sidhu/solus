# Git actions in the project panel

The Git card of the project panel on desktop and web shows the branch and its changes. The action rows **Commit and push**, **Create or sync pull request**, and **Discard changes** start hidden, because the agent usually commits and pushes for you.

## Show the Git actions

1. Right-click the project panel or press Shift+F10 in the panel. You can also go to **Settings** → **Appearance** → **Project panel** → **Choose**.
2. In **Git**, turn on the rows that you want.

If you chose your project panel rows in an earlier version, Solus keeps your choice. The **Everything** preset shows all rows. **Reset** in Appearance restores the default order and hides the Git actions again.

Drag a card by its heading to move it. Drag a row to move it within its card. You can also reorder cards and rows in **Choose**, including hidden ones. Drag them or focus one and press Alt+↑ or Alt+↓ (Option on Mac).

Opt+Shift+C (Commit and push) works when its row is hidden.

## Cancel a push

During **Push** or **Commit and push**, select **Cancel** in the progress message. When the **Commit and push** row shows, you can also select the × at its right side. On mobile, open **Git controls** and select **Cancel push**.

- A commit that Solus made before you canceled stays on the branch. Push it again when you are ready.
- If you cancel before the commit, your changes stay uncommitted.
- Cancel cannot undo a push that the remote already received. Solus checks the remote and tells you when the push went through.
- If Solus cannot reach the remote to check, it tells you that the result is not known. Refresh the Git status to see the branch state.

The host must run a version of Solus that can cancel a push. With an older host, **Cancel** does not show.

## Choose a repository

For sessions with several repositories, select the one you want before running a Git action. If you cannot see the repositories, open **Settings → Appearance → Project panel → Git** and turn on **Repositories**.

A second worktree of an existing repository does not appear automatically. Attach it as a folder to work there. If the agent changes files in another repository, it can appear in the Git list without being attached to the session.
