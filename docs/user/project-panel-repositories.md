# Repository rows in the project panel

When a session works in more than one repository, the Git card of the project panel on desktop and web starts with one row for each repository. You can hide these rows and keep the Git rows, or hide the Git rows and keep these rows.

## Which repositories get a row

Each repository that the session works in gets a row. When the agent changes a file in a different repository, that repository gets a row with the mark **Not attached**.

A second worktree of a repository that the session already has gets no row, also when the agent changes a file there. This applies to the worktrees that Solus makes and to the ones that you make with `git worktree add`. To work in such a worktree from this session, attach it as a folder.

When an attached folder has the same name as a different row, its name also shows the folder that holds it, for example `solus (trees)`.

## Show or hide the rows

1. Right-click the project panel, or press Shift+F10 while focus is in the panel. You can also open **Settings**, then **Appearance**, then **Project panel**.
2. Select **Git**.
3. Set the **Repositories** switch.

**Repositories** is on by default. The **Standard** preset shows the rows again.

## When the repository rows are hidden

The Git rows stay. They work in the working directory. When the working directory is not a repository, they work in the first repository of the session. The title of the Git card shows the name of that repository.

To use the Git rows in a different repository, show the repository rows again. Each session keeps the repository that you chose before you hid the rows.

## When only the repository rows show

The Git card has no actions below the rows. Select a row to open the files of that repository.
