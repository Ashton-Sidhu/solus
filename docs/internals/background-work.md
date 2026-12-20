# Background task ownership

A provider run can be replaced while its commands keep running. The [session owns the task list](../../packages/server/src/execution/sessions/background-work.ts) so a handoff cannot orphan work. Each task still belongs to the provider thread that started it. Stop must reach that thread even after a provider switch.

A running task and a reason to wait are different facts. A dev server can outlive a completed turn, while a child agent’s result may be required to finish it. A sign-in that needs the user can also hold a turn. Deriving session status from the task count alone would suppress completion notifications or hide a request for help.

A provider can exit without announcing the end of a task. The host must be able to settle that task and give reconnecting clients the same view as clients that saw the completion.
