# Performance regression checks

Adapted from T3 Code's internal docs (MIT).

No CI job measures performance. The checks below are scripts that a maintainer runs and compares by hand. Goal and baseline files record targets and past results. They do not gate anything.

| Checks | Run | Source |
| :-- | :-- | :-- |
| Session open, host to paint | `bun tests/benchmarks/session-open.ts [--cpu-throttle 4]` | [`session-open.ts`](../../tests/benchmarks/session-open.ts), [`session-open-goal.json`](../../tests/benchmarks/session-open-goal.json) |
| History read on the host | `bun tests/benchmarks/session-open-server.ts [--busy]` | [`session-open-server.ts`](../../tests/benchmarks/session-open-server.ts) |
| History page, host and client | `bun tests/benchmarks/history-page.ts` | [`history-page.ts`](../../tests/benchmarks/history-page.ts) |
| Transcript reactivity | `bun tests/benchmarks/transcript.ts` | [`transcript.ts`](../../tests/benchmarks/transcript.ts) |
| Picker search | `bun tests/benchmarks/picker-search.ts [--scale N]` | [`picker-search.ts`](../../tests/benchmarks/picker-search.ts) |
| Web bundle load | `bun scripts/bench-web-load.ts label=<dir> …` | [`bench-web-load.ts`](../../scripts/bench-web-load.ts) |
| Desktop cold start | `bun scripts/measure-startup.ts` | [`measure-startup.ts`](../../scripts/measure-startup.ts) |
| Mobile feed data path | `bun scripts/measure-mobile-workloads.ts` | [`measure-mobile-workloads.ts`](../../scripts/measure-mobile-workloads.ts) |
| Host freezes | Settings → Hosts → Resources, `event_loop_stalled` | [Host diagnostics](../operations/host-diagnostics.md) |

Usage for the web load benchmark and startup profiling is in [Development](../operations/00_development.md#running-dev-servers).

## Running them

- Baselines come from one machine. Compare runs on the same machine, not against a checked-in number from another. `transcript.ts` throws for a case with no baseline row, and `picker-search.ts --record-baseline` writes a new one.
- `session-open.ts` drives the built standalone server and web client in `dist/`, and refuses a dev-mode Svelte build. `measure-startup.ts` launches a packaged app. Agents do not build, so ask the developer for the build.
- Benchmarks that need a data directory create a temporary one, except `cloud-connect.ts`, which uses `SOLUS_DATA_DIR` when it is set. `session-open.ts --real` and `session-search-real.ts` read the developer's own Claude transcripts and copy them in. Never point a benchmark at a live data directory.
- The benchmarks read the app's own performance marks: `solus:workspace-code` in the web client, and the `solus.*` boot and mount marks. Renaming a mark breaks the run or drops that phase from the results.
- Do not time anything against a dev host. It logs at debug level and serializes every session event a second time to log its size.
- `measure-mobile-workloads.ts` times the mobile feed's data path in Bun. It measures no renders, no Hermes, and no device.

## Wire size

Nothing enforces a byte budget. `session-open.ts` reports each fixture's history size before and after deflate, and `session-open-goal.json` holds the target. On a dev host, `dev.log` has the size of each event and history load:

```bash
jq -c 'select(.msg == "session_load_bytes" or .msg == "session_event_bytes")' dev.log
```

Core wire invariants:

- **Bounded history.** History loads in pages of turns ([`session-history-page.ts`](../../packages/client-core/src/session-history-page.ts)). A client with a cached copy sends the hashes of the blocks it holds, and the host marks those blocks reused instead of resending them ([`history-blocks.ts`](../../packages/server/src/data/sessions/history-blocks.ts)).
- **No tool result bodies on the wire.** The [transcript projection](../../packages/server/src/data/sessions/result-projection.ts) replaces a tool result with its size, the head of an error, and the few typed fields the UI draws (questions, secrets, artifacts, child agent reports). The full result stays on the host. Long strings in a finished tool's input are left out the same way and loaded on demand with `loadSessionToolInputs` ([`session-tool-inputs.ts`](../../packages/server/src/data/sessions/session-tool-inputs.ts)).
- **Compressed frames.** The WebSocket server deflates larger frames ([`websocket.ts`](../../packages/server/src/transport/websocket.ts)). Measure deflated bytes when the transport matters, as `session-open.ts` does.

## Host process

- The stall monitor logs each event-loop freeze as `event_loop_stalled`, with hotspots when a CPU profile covers it. See [Host diagnostics](../operations/host-diagnostics.md).
- The [logger](../../packages/server/src/logger.ts) buffers entries and appends asynchronously, one write at a time. When the buffer is full it drops entries and later logs how many. Only the final flush on exit or crash is synchronous.
- Each span that ends is written to `metrics.db` synchronously on the main thread ([`sqlite-exporter.ts`](../../packages/server/src/execution/observability/sqlite-exporter.ts)), and an open turn span is rewritten when it changes. A span costs a SQLite transaction: record one per turn, step, or tool call, never per streamed delta.
- The desktop app defers restart recovery and the session indexer until its window mounts or a deadline passes, so they do not compete with first paint.

## Client rendering

- Svelte rules for the transcript, the conversation pool, and `$state` updates are in the "Svelte 5 performance" section of [the workspace guide](../../packages/workspace-ui/CLAUDE.md).
- `solus/no-list-building-getters` rejects a getter in a reactive class that builds a list on each read. One read per row then costs rows times list.
- A looping animation must stop when no one can see it. Transcript rows pause their CSS animations off screen with `pauseWhenOffscreen` ([`visible-animation.ts`](../../packages/workspace-ui/src/components/conversation/lib/visible-animation.ts)).

## Mobile looping animations

`apps/mobile/package.json` turns on Reanimated's `DISABLE_COMMIT_PAUSING_MECHANISM`. With it, a continuous Reanimated animation (`withRepeat`) commits to the shadow tree every frame and can starve React's commits. Run looping animations with React Native's `Animated` and `useNativeDriver: true`, as [`DotMatrix.tsx`](../../apps/mobile/src/components/ui/DotMatrix.tsx) and [`thread-work-log.tsx`](../../apps/mobile/src/features/threads/thread-work-log.tsx) do. The work-log shimmer also stops when the app is inactive, the screen loses focus, or reduce motion is on.
