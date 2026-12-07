# Balance new sessions

With **Balance new sessions** enabled, Solus prefers eligible machines that
usually stay online. It uses an often-offline machine when it is the only
eligible choice with enough CPU and memory. Within each group, Solus uses
the machine preference, CPU capacity and free memory. A machine set to
**Manual only** is excluded from automatic selection. Choosing a machine,
branch, or worktree yourself keeps that choice. Existing sessions stay on
their machine.

Each execution host checks its own reachability every five minutes, even
when all clients are closed. A linked host must get its own installation ID
back from its public health endpoint. An unlinked host counts a check while
its server is running. Sleep and missed checks leave gaps.

Solus counts the completed five-minute slots in each of the last three
24-hour periods. A day qualifies with at least 22 hours of answers. Two
qualifying days establish that the machine usually stays online. Two missed
days establish that it is often offline. Until two complete days agree, or
when an older host has no history, Solus uses the normal preference and
capacity score. Machine names and display settings have no effect.

This rule follows [T3 Code #49772](https://github.com/pingdotgg/t3code/pull/49772).
