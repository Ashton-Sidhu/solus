# Claude auto memory

Claude Code can save notes about a project and read them again in later sessions. This is "auto memory". The notes are in the Claude config folder, under `projects/<project>/memory`.

You can turn auto memory off in Solus. This setting does not change `CLAUDE.md` files. Claude still loads them.

## Turn it off for all projects

1. Open Settings → Providers.
2. Select a Claude instance.
3. In **Runtime**, set **Auto memory** to **Off**.
4. Select **Save changes**.

The setting applies to new turns of that Claude instance in all projects on this host. A turn that runs now keeps its setting.

## Turn it off for one project

1. Open Settings → Projects and select the project.
2. In **Providers for this project**, set **Claude auto memory**:
   - **Inherit host setting** uses the setting of the Claude instance.
   - **Use Claude's setting** keeps auto memory as Claude's own `settings.json` sets it, also when the instance turns it off.
   - **Off for this project** turns auto memory off in this project and its worktrees.

**Reset to host settings** also removes this project choice.

Turning off auto memory leaves existing notes in place. Changes you make on desktop or web also apply to sessions you start on mobile.
