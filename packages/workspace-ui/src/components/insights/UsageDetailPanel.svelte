<script lang="ts">
  import { Skeleton } from "../ui/skeleton";
  import DurationHistogram from "./DurationHistogram.svelte";
  import { durationHistogram } from "./lib/duration-plot";
  import { formatDuration, formatRoundDuration } from "./lib/format";
  import { PART_CALL_LIMIT, usageSubject, type UsageGrouping, type UsageRow } from "./lib/tool-usage";
  import type { UsageDetail } from "./tools-insights.store.svelte";

  interface Props {
    row: UsageRow;
    grouping: UsageGrouping;
    detail: UsageDetail | null;
    error: string | null;
    onOpenTurn: (traceId: string, spanId?: string | null) => void;
  }

  let { row, grouping, detail, error, onOpenTurn }: Props = $props();

  const SHOWN_PARTS = 5;
  const PART_HEADINGS = { command: "Commands that took the time", file: "Files that took the time", tool: "Tools that took the time" } as const;

  const subject = $derived(usageSubject(grouping, row.key));
  const histogram = $derived(detail ? durationHistogram(detail.durations, row.slowMs) : null);
  const parts = $derived((detail?.parts ?? []).toSorted((a, b) => b.totalMs - a.totalMs).slice(0, SHOWN_PARTS));
  const failures = $derived((detail?.failures ?? []).toSorted((a, b) => b.calls - a.calls).slice(0, SHOWN_PARTS));
  const otherFailures = $derived(row.failed - failures.reduce((sum, part) => sum + part.calls, 0));
  const spread = $derived(
    `Half end in ${formatDuration(row.typicalMs)}.${row.slowMs > row.typicalMs ? ` One in 20 runs longer than ${formatDuration(row.slowMs)}.` : ""}`,
  );
</script>

<div class="flex min-w-0 flex-col gap-5">
  <header>
    <h3 class="truncate text-[1.25rem] leading-7 font-medium tracking-[-0.015em]" title={row.label}>{row.label}</h3>
    <p class="text-insights-table text-balance tabular-nums text-muted-foreground">
      {spread}
    </p>
  </header>

  {#if error}
    <p class="text-insights-table text-(--failure)" role="alert">{error}</p>
  {:else if !detail}
    <div class="flex flex-col gap-5" aria-hidden="true">
      <Skeleton class="h-24 w-full rounded-lg opacity-60" />
      {#each [0, 1, 2, 3] as line (line)}<Skeleton class="h-3 w-full rounded opacity-45" />{/each}
    </div>
  {:else}
    {#if histogram}
      <DurationHistogram {histogram} typicalMs={row.typicalMs} slowMs={row.slowMs} />
    {/if}

    {#if parts.length > 0 && subject}
      <section class="border-t border-(--hairline) pt-5">
        <h4 class="flex items-baseline justify-between gap-3 pb-1.5 text-workspace-chrome font-medium">
          {PART_HEADINGS[subject]}
          {#if detail.isPartial}<span class="shrink-0 text-insights-chrome font-normal text-muted-foreground">{PART_CALL_LIMIT} slowest</span>{/if}
        </h4>
        <ul>
          {#each parts as part (part.name)}
            <li class="grid h-7 grid-cols-[minmax(0,1fr)_auto_4rem] items-center gap-x-3 text-insights-table tabular-nums">
              <span class="truncate {part.isCode ? 'font-mono text-insights-chrome' : ''}" title={part.name}>{part.name}</span>
              <span class="text-muted-foreground">{part.calls.toLocaleString()} {part.calls === 1 ? "run" : "runs"}</span>
              <span class="text-right">{formatRoundDuration(part.totalMs)}</span>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if row.failed > 0}
      {@const latest = detail.latestFailure}
      <section class="border-t border-(--hairline) pt-5">
        <h4 class="flex items-baseline justify-between gap-3 pb-1.5 text-workspace-chrome font-medium tabular-nums">
          {row.failed.toLocaleString()} {row.failed === 1 ? "call" : "calls"} failed
          {#if latest}
            <button
              type="button"
              class="shrink-0 cursor-pointer rounded-md text-insights-chrome font-normal text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:tap-area"
              onclick={() => onOpenTurn(latest.traceId, latest.spanId)}>Open the latest</button
            >
          {/if}
        </h4>
        <ul>
          {#each failures as part (part.name)}
            <li>
              <button
                type="button"
                class="-mx-2 grid h-7 w-[calc(100%+1rem)] cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 overflow-hidden rounded-md px-2 text-left text-insights-table tabular-nums outline-none hover:bg-[var(--wash-1)] focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10"
                title="Open the latest one"
                onclick={() => part.latest && onOpenTurn(part.latest.traceId, part.latest.spanId)}
              >
                <span class="truncate {subject === 'tool' ? '' : 'font-mono text-insights-chrome'}">{part.name}</span>
                <span>{part.calls.toLocaleString()}</span>
              </button>
            </li>
          {/each}
          {#if failures.length > 0 && otherFailures > 0}
            <li class="flex h-7 items-center justify-between text-insights-table tabular-nums text-muted-foreground">
              Others <span>{otherFailures.toLocaleString()}</span>
            </li>
          {/if}
        </ul>
      </section>
    {/if}
  {/if}
</div>
