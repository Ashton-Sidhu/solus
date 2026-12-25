# Settings across hosts

[Host selection](../../packages/workspace-ui/src/components/settings/lib/settings-host.svelte.ts) belongs to the client. Opening Settings from a host-specific action must target that host. A generic Settings link cannot tell the receiving device which machines the sender had connected.

The [scope of a settings page](../../packages/workspace-ui/src/components/settings/lib/settings-scope.ts) follows who owns the data. An edit to a shared control can affect every selected host, so a policy lock on one must prevent an apparent success on the others. Creating a resource still needs a single destination. Personal and device preferences keep their own scope even when the user selects all hosts.
