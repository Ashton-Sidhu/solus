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

## The recorder

`CpuProfiler` (`packages/server/src/host/cpu-profiler.ts`) samples the main thread
each 2 ms.

- With debug logs on, as in `bun run dev`, the recorder always runs, so each freeze
  has its cause.
- In a packaged app it runs only when a person or an agent asks for a profile. A
  freeze then shows its time and length, but not its cause.

The first start of the V8 profiler stops the process for about 200 ms when the heap
is large. A later start costs about 1 ms only if another profile still runs. For
this reason, the recorder starts each 30-second window before it ends the last one.
Do not change it to stop first and then start.

## Metrics database

`metrics.db` is large, and its reads are synchronous on the main thread. Only Insights
reads it: the Insights page, the Insights agent tool, and the pull of Insights from an
organization. A turn only writes. It keeps the child timings in memory (`span-table.ts`)
and calculates the measures when it ends.

The first Insights read closes the turns that an earlier process left open. Each Insights
read first measures the turns that got a span after they ended.
