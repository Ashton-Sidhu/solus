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

## How it works

Solus gives `autoMemoryEnabled: false` to Claude Code as a flag setting for each turn. A flag setting has priority over the user and project `settings.json` files. Solus does not delete notes that Claude saved before. Codex and Google Antigravity do not have this setting.

The mobile app does not show this setting. It shows only the account name and the config folder of a Claude instance. A choice that you make on desktop or web applies to sessions that you start from mobile too, because the host applies it.
