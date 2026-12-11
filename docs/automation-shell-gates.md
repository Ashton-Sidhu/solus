# Scheduled automation shell gates

In the automation editor, select a once, interval, or cron schedule and enter an optional shell script. The host runs the script in the selected checkout as the automation owner. For a new worktree, the host creates the checkout without model-based branch naming. The checkout remains available under the host’s normal worktree retention settings. Run now and webhook deliveries bypass the gate.

Exit zero to start the agent. Any other exit code skips the run. Script output is ignored. A skipped run has a history entry and uses no model. A launch error, signal, or timeout fails the run before the agent starts. The default timeout is 60 seconds. Set a whole number from 1 to 600 seconds to change it.

The script can read and write the file named by the SOLUS_GATE_STATE_FILE environment variable. This path belongs to one automation on its host and stays the same across runs and new worktrees. The script must handle the first run when the file does not exist. On Unix the script runs in /bin/sh. On Windows it runs in cmd.exe.

Agents can set gate_script and gate_timeout_seconds with manage_automations create or update. Set gate_script to null to remove the gate. Only the automation owner can change or enable a gated action.

The exit-code rules follow the [merged upstream implementation](https://github.com/pingdotgg/t3code/pull/50365/files).
