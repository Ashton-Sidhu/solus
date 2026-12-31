# Where to read a session

The authority for a session’s place in a list can differ from the host that runs it. Use [session home](../../packages/client-core/src/session-home.ts) for listing and search. An organization can keep a published cloud session available while its machine sleeps. When policy disables cloud copies, falling back to that same directory could expose stale sessions.

Prefer a connected execution host for the conversation because it has the full provider transcript. A [cloud copy](../user/saving-sessions.md) can omit tool output and cannot accept a new turn on its own. Never infer that a host is reachable from the presence of its session in a list.

A personal machine can publish a copy while remaining the authority for its sessions. Signing into a client alone does not authorize uploading a host’s history. Keep the host’s account connection and the organization’s policy separate when deciding whether to sync.

The same authority owns shared state: whether a session is settled, held open, or excluded from automatic settlement. Change it only through [the session lifecycle](../../packages/server/src/data/sessions/session-lifecycle.ts), at the session’s home. A copy takes that state from its home’s report. If a copy settled by itself, the next report would undo it, and the home would never learn of the change. Personal state, such as archive and snooze, is separate and belongs to one person.
