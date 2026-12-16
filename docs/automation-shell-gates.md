# Pre-run scripts for scheduled automations

A pre-run script decides if a scheduled run starts the agent. In the code it is the shell gate (`gateScript`).

On desktop and web, select a schedule, select Edit, and add the script above Instructions. An automation with no script shows the section only while you edit, and a manual automation does not show it. On mobile, the script is above the prompt in the editor and is always there, so that a schedule change does not move the page.

The host runs the script in the selected checkout as the automation owner. For a new worktree, the host creates the checkout without model-based branch naming. The checkout remains available under the host’s normal worktree retention settings. Run now and webhook deliveries bypass the script.

Exit zero to start the agent. Any other exit code skips the run. Script output is ignored. A skipped run has a history entry and uses no model. A launch error, signal, or timeout fails the run before the agent starts. The default timeout is 60 seconds. Set a whole number from 1 to 600 seconds to change it.

The script can read and write the file named by the SOLUS_GATE_STATE_FILE environment variable. This path belongs to one automation on its host and stays the same across runs and new worktrees. The script must handle the first run when the file does not exist. On Unix the script runs in /bin/sh. On Windows it runs in cmd.exe.

Agents can set gate_script and gate_timeout_seconds with manage_automations create or update. Set gate_script to null to remove the script. The tool description and the automation instructions tell an agent to add one when a cheap shell check can tell that a run has nothing to do. The describe field of New automation asks for the same. Only the automation owner can change or enable an automation that has a script.

The exit-code rules follow the [merged upstream implementation](https://github.com/pingdotgg/t3code/pull/50365/files).

## Target sessions

In the automation editor, select **Target session** under **Setup** on desktop and web or **Context** on mobile. The default, **New session per run**, keeps each run separate. Select it again to clear a target.

Select a session you own on the same host and in the same organization. The automation uses the session’s folder, model, and permissions. It cannot create a separate worktree. The host runs the pre-run script in the session folder before it queues a scheduled prompt. Run now and webhook deliveries still bypass the script.

- **Queue** starts a turn when the session is idle. If a turn is active, the prompt waits.
- **Steer or start** can send the prompt to an active Claude or Codex turn when the provider is ready and the turn uses the same login and settings. If the session is idle, the host starts a turn. If steering is unavailable or the provider refuses the prompt, it stays in the queue.

The run shows **Queued** until delivery. A later schedule time can retry delivery of the same queued prompt. It does not add a second prompt. A new turn finishes the run when the turn ends. A steer finishes the run when the provider accepts the prompt. After a restart or an uncertain delivery, check the session history before you resume or remove the held prompt. If the host or owner changes, delivery fails.

Agents can set `target_session_id` and `delivery` with `manage_automations` create or update. The delivery values are `queue` (default) and `steer`. Set `target_session_id` to `null` to clear the target. In `read_automations` runs, a waiting run has status `running`, `queued: true`, and the target session ID.
