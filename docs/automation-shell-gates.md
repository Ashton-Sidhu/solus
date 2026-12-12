# Pre-run scripts for scheduled automations

A pre-run script decides if a scheduled run starts the agent. In the code it is the shell gate (`gateScript`).

On desktop and web, select a schedule, select Edit, and add the script above Instructions. An automation with no script shows the section only while you edit, and a manual automation does not show it. On mobile, the script is above the prompt in the editor and is always there, so that a schedule change does not move the page.

The host runs the script in the selected checkout as the automation owner. For a new worktree, the host creates the checkout without model-based branch naming. The checkout remains available under the host’s normal worktree retention settings. Run now and webhook deliveries bypass the script.

Exit zero to start the agent. Any other exit code skips the run. Script output is ignored. A skipped run has a history entry and uses no model. A launch error, signal, or timeout fails the run before the agent starts. The default timeout is 60 seconds. Set a whole number from 1 to 600 seconds to change it.

The script can read and write the file named by the SOLUS_GATE_STATE_FILE environment variable. This path belongs to one automation on its host and stays the same across runs and new worktrees. The script must handle the first run when the file does not exist. On Unix the script runs in /bin/sh. On Windows it runs in cmd.exe.

Agents can set gate_script and gate_timeout_seconds with manage_automations create or update. Set gate_script to null to remove the script. The tool description and the automation instructions tell an agent to add one when a cheap shell check can tell that a run has nothing to do. The describe field of New automation asks for the same. Only the automation owner can change or enable an automation that has a script.

The exit-code rules follow the [merged upstream implementation](https://github.com/pingdotgg/t3code/pull/50365/files).
