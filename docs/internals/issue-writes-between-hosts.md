# Issue writes between hosts

The host running a session may have no access to its issue tracker. A [desktop or web client](../../packages/workspace-ui/src/contexts/outbox/issue-writes.ts) connected to both hosts delivers queued writes. A tool can acknowledge queuing before the provider has accepted the change, so it must distinguish those outcomes. Delivery may wait while the person uses only mobile.

Keep the [outbox](../../packages/server/src/sync/outbox/outbox-store.ts) private to the person who initiated the write. The receiving host applies the change with that person’s current permissions. Trusting an author in the payload or using the host owner’s account would allow the relay to grant access.

A disconnect after delivery can lose the acknowledgement. Deduplicate by person and write at the receiving host so a retry cannot post a second comment or let another person’s receipt suppress a legitimate write.
