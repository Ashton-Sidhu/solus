# Host diagnostics

Use this page to find why a Solus host is slow. The Solus server process answers
each click and key. In the desktop app it is Electron's main process. If its main
thread is busy, the full app waits.

## Where to read it

- **Settings → Hosts → a host → Resources → Solus server process**, on desktop and
  web. Only a host admin sees it.
- **`solus_host_check`**, for agents: `diagnostics: true` reads the same facts, and
  `cpu_profile_seconds` (1 to 10) records a CPU profile.
- **`dev.log`**: each freeze is one `event_loop_stalled` entry. Its `hotspots`
  field names the code.

```bash
jq -c 'select(.msg == "event_loop_stalled") | [.ts, .stalledMs, .hotspots]' dev.log
```

The mobile app has no process monitor, so it does not show these facts.

## What it shows

- **Load**: how busy the main thread was in the last 5 seconds, the JavaScript
  heap and its limit, the time in garbage collection, and the memory of the process.
- **Recent freezes**: the last 20 times that the main thread could not answer. The
  list starts again empty when the server starts.
- **CPU profile**: records the server for 5 seconds. It shows the functions that
  used the most time, and saves a `.cpuprofile` file in the log folder of the host.
  Chrome DevTools opens that file.

A hotspot names the nearest Solus function, then the Node call inside it, for
example `readSidecar → readFileUtf8 (index.js:1200)`. The line is a line of the
built file.

In a packaged app, start a CPU profile before reproducing the freeze. Without a recording, Solus can report when the freeze happened and how long it lasted, but cannot identify the function responsible.
