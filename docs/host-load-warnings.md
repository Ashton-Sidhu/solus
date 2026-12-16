# Machine load warnings

A host tells its clients when work on the machine stalls. Each client shows a
notice for that host. The person can hide the notice on their device.

This feature follows T3 Code PR #45273 ("machine load warnings can be hidden").

## What counts as load

Only a severe cause gets a notice. A busy machine works as intended, so it gets
no notice. The host checks three causes. The most actionable cause is first:

| Cause    | Severe when                                                                                   | Leaves when            |
| -------- | --------------------------------------------------------------------------------------------- | ---------------------- |
| `memory` | Linux PSI `memory full avg10` ≥ 10 %, or macOS reports warning or critical pressure and Solus uses more than 8 GiB | PSI < 4 %, or either Mac condition ends |
| `disk`   | Free space on the disk of the Solus data folder < the smaller of 5 GiB and 5 % of the disk    | Free space ≥ 1.25 × that |
| `cpu`    | Linux PSI `cpu some avg60` ≥ 60 %, else the one-minute load average per CPU ≥ 3               | 40 % of the threshold   |

An unreadable signal keeps its last state except for Mac memory, which needs
both readings. Windows has no PSI and no load average, so on
Windows only the disk cause applies.

The code is `packages/server/src/host/host-load.ts`.

## Memory on a Mac

The host reports the macOS pressure level even when the notice is hidden.
Only a warning (2) or critical reading (4) starts a single footprint check.
The packaged resource monitor reads physical memory for the host process and
its descendants, including agents, tools and terminals. On desktop the host
runs in the Electron main process. A remote connection measures only the
reporting host. An absent monitor or missing total suppresses the notice.

The host counts each process once. A tool belongs to its nearest live agent
ancestor. A process that started after its agent registration cannot own that
agent's session. The notice estimates total agent memory and lists the three
largest groups. Shared Codex servers form one group. Claude and ACP sessions
can have links when the host can verify ownership and the reader can see the
session. Open a link to use the session's normal Stop action. The host sends
rounded amounts and visible session names and IDs. It sends no process table.

A brief dip hides the notice but keeps its dismissal for up to 30 seconds.
Two consecutive normal pressure readings clear the episode. A change from
warning to critical starts another episode. Timed hides still apply.

See [T3 Code #55323](https://github.com/pingdotgg/t3code/pull/55323).

## How a client gets it

- `hostLoadWatch` returns the current `HostLoad` and keeps the host sampling
  every 5 s. `hostLoadUnwatch` ends the watch. A disconnect also ends it.
- `host.loadChanged` goes only to the clients that watch, and only when the
  load changes. The disk space in it is coarse, so a disk that fills slowly
  does not send an event at each sample.
- With no watcher, the host reads nothing.
- `HostLoad.readings` gives the readings behind each severe cause: memory in
  use and its pressure signal, free and total disk space with the limit, and
  CPU waiting or load per CPU with CPU in use. A calm cause has no reading.
  The host rounds each reading (percentages to 5, the load to 0.5, free bytes
  coarsely), so a reading that moves a little sends no event. The host reads
  memory in use only while memory is severe, because on macOS that read starts
  a process. An older host sends no readings; a client then shows only the
  text, and the free disk space from `diskAvailableBytes`.
- The `hostLoad` capability tells a client that the host has the watch. A
  client does not watch an older host, and shows no notice for it.

In `HostFacts` (`packages/client-core/src/host-facts.ts`), `load` is a fact.
Reading it starts the watch. A dropped connection clears it, so a client never
shows an old reading as current. A reconnect reads the fact again, and that
read starts a new watch.

## Episodes

`HostLoad.severeSince` gives, for each severe cause, the time it became severe
on the host's clock. One time is one episode. A new episode starts when:

- a cause clears and then becomes severe again, or
- no client watched for more than 30 s, because the problem can have cleared
  and come back while nobody watched. A host restart also starts a new episode.

A quick reconnect keeps the episode.

## Hiding a notice

The person can hide one host's notice in three ways:

- **Until it clears** hides the current episode of each cause that the notice
  showed. A new episode shows the notice again.
- **For 1 hour** hides the notice for one hour from the press, also if a new
  episode starts.
- **Until tomorrow** hides the notice until 9:00 the next local day.

A hide applies to one host and one cause. A different cause on the same host
shows a new notice. The shared rules are in
`packages/client-core/src/host-load-notice.ts`.

Hides stay on the device. They do not sync to the account or to a host:

- Desktop and web keep them in `localStorage` (`solus.hostLoadDismissals`).
  The windows of one origin share them.
- Mobile keeps them in its preferences (`hostLoadDismissals`).

When a timed hide ends, the notice shows again on time. A client does not wait
for the next load event.

## Where it shows

- **Desktop and web.** At the bottom of the session sidebar, one notice for each
  strained host. The close button hides that notice until it clears. It appears
  on hover or keyboard focus and is always visible on touch. The notice opens a
  popover with the explanation and all three hide options. After a hide, focus
  returns to the prompt.
- **Mobile.** In the bottom notice slot of the session list, as in T3 Code. An
  undo notice takes the slot while it shows. The slot shows one host's notice
  at a time. When that notice is hidden, the next strained host's notice shows.
  A chevron expands the pill to show the explanation and the hide options. A
  swipe hides the notice until it clears.

The notice names the affected machine, even when only one is connected.
Beside the title, it shows the main number of the first cause: memory in use,
free disk space, or CPU in use. The explanation lists each reading with a bar,
and a tick on the bar marks where the cause becomes severe
(`hostLoadNotice` in `packages/client-core/src/host-load-notice.ts`).

## Differences from T3 Code

- The notice opens sessions. The Stop action stays in the session.
- Solus does not read I/O pressure.
- Every Solus host that has the capability sends `severeSince`, so "until it
  clears" is always offered.
- T3 Code shows one combined notice for all machines. Solus shows a notice for
  each host.

## Disk readings

Only the Solus data disk controls the low-space warning. The host checks
mounted disks at most once a minute while a client watches. Discovery has
a two-second deadline, a 128 KiB output limit, and a 64-disk limit.
If discovery stops early, the host marks the report as partial.
If discovery fails, the data disk can still have a reading. Older hosts can
supply that reading during a low-space warning.

See [T3 Code #49104](https://github.com/pingdotgg/t3code/pull/49104).
