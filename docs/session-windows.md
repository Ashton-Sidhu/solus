# Desktop session windows

To move the main desktop window, drag the empty space in the sidebar above or beside Settings, Notifications and Account. You can still click each button.

Choose **Open session in own window** from the session menu or command palette. The default shortcut is Alt+Shift+0 (Option+Shift+0 on Mac). Use the same shortcut or the return button to bring the session back to the main window. The placeholder in the main window can show or return the session.

The window has its own Files and Changes pane. File links, changed file summaries, turn diffs and file links in diffs open there. Changes keeps the selected review scope. Use the maximize control to give the pane the whole window. On a narrow window, choose Chat, Files, Changes or Terminal to use the available space. The session draft stays in the window.

| Action | Default keys |
| --- | --- |
| Focus the composer | Command+L on Mac or Ctrl+L elsewhere |
| Files | Alt+Shift+semicolon |
| Changes | Alt+Shift+D |
| Terminal | Alt+Shift+backquote or Alt+Shift+Y |
| Move between chat, the open side pane and terminal | F6 or Shift+F6 |
| Maximize or restore the side pane | Alt+M |

The terminal opens a shell in the session's working folder, on its execution host. The host must support the terminal RPC and grant host administrator access. This is a separate shell from the agent. The session action list keeps the external option to resume an agent session when available. The terminal accepts interactive input and Ctrl+C. The minus button hides the shell and keeps it running. The close button ends it. A shell exit or a lost connection allows a fresh start with **Restart**.

Returning to main, closing the window, changing the working folder or disconnecting ends the shell. The host checks the caller's permission and connection on terminal operations. It pauses output when the reader falls behind and releases abandoned shells. Terminal input does not go to the RPC debug log.

The window belongs to the desktop shell. Web and mobile do not create native desktop windows. The window layout and shell work the same way with Claude and Codex.
