<script lang="ts">
  import { ChevronDown as CaretDownIcon } from "@lucide/svelte";
  import * as TooltipUI from "../ui/tooltip";
  import type { CoverageEntry, CoverageReading } from "./lib/coverage-readings";
  import { formatDuration, formatPercent } from "./lib/format";
  import {
    PROVIDER_WAIT_CAUSES,
    PROVIDER_WAIT_EXPLANATION,
    PROVIDER_WAIT_KIND,
  } from "./lib/span-palette";
  import { spanDetailLabel, type TraceView } from "./lib/waterfall";

  interface Props {
    trace: TraceView;
    reading: CoverageReading;
  }

  let { trace, reading }: Props = $props();

  let gapsOpen = $state(false);

  const gapSegments = $derived(
    trace.gapSummaries.reduce((total, gap) => total + gap.segments, 0),
  );
  const gapMs = $derived(trace.gapSummaries.reduce((total, gap) => total + gap.ms, 0));
</script>

{#snippet legendEntry(entry: CoverageEntry, hinted: boolean)}
  <span
    class="h-[3px] w-2 shrink-0 translate-y-[-2px] rounded-full"
    style="background:{entry.color}"
    aria-hidden="true"
  ></span>
  <span
    class="truncate {hinted
      ? 'underline decoration-muted-foreground/50 decoration-dotted underline-offset-4'
      : ''}">{entry.label}</span
  >
  <span class="shrink-0 tabular-nums text-foreground">{entry.value}</span>
  {#if entry.secondary}
    <span class="shrink-0 tabular-nums">{entry.secondary}</span>
  {/if}
{/snippet}

<div class="flex flex-col gap-2 text-insights-chrome">
  <div
    class="flex h-1.5 gap-px overflow-hidden rounded-full"
    role="img"
    aria-label={reading.description}
  >
    {#each reading.entries as entry (entry.key)}
      <span
        class="transition-[flex-grow] duration-300"
        style="flex:{Math.max(0.4, entry.share * 100)} 0 0;background:{entry.color}"
        title={entry.title}
      ></span>
    {/each}
  </div>

  <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
    {#each reading.entries as entry (entry.key)}
      {#if reading.id === "kind" && entry.key === PROVIDER_WAIT_KIND}
        <TooltipUI.Root>
          <TooltipUI.Trigger>
            {#snippet child({ props })}
              <button
                {...props}
                type="button"
                class="flex min-w-0 cursor-help items-baseline gap-1.5 rounded-sm border-0 bg-transparent p-0 text-left text-insights-chrome text-muted-foreground outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--primary)"
              >
                {@render legendEntry(entry, true)}
              </button>
            {/snippet}
          </TooltipUI.Trigger>
          <TooltipUI.Content
            side="bottom"
            align="start"
            class="max-w-80 items-stretch p-0 text-left font-normal whitespace-normal"
          >
            <div class="flex max-w-80 min-w-0 flex-col gap-1.5 p-2.5">
              <div class="font-medium text-(--solus-text-primary)">{entry.label}</div>
              <p class="m-0 text-(--solus-text-secondary) text-pretty">
                {PROVIDER_WAIT_EXPLANATION}
              </p>
              <ul class="m-0 flex list-disc flex-col gap-0.5 pl-3.5 text-(--solus-text-tertiary)">
                {#each PROVIDER_WAIT_CAUSES as cause (cause)}
                  <li class="text-pretty">{cause}</li>
                {/each}
              </ul>
            </div>
          </TooltipUI.Content>
        </TooltipUI.Root>
      {:else}
        <span
          class="flex min-w-0 items-baseline gap-1.5 text-muted-foreground"
          title={entry.title}
        >
          {@render legendEntry(entry, false)}
        </span>
      {/if}
    {/each}

    {#if reading.note}
      <span class="text-muted-foreground">{reading.note}</span>
    {/if}

    <span class="flex-1"></span>

    {#if reading.id === "kind" && trace.gapSummaries.length > 0}
      <button
        type="button"
        class="flex shrink-0 cursor-pointer items-center gap-1 rounded-sm text-muted-foreground outline-none transition-colors select-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--primary)"
        aria-expanded={gapsOpen}
        onclick={() => (gapsOpen = !gapsOpen)}
      >
        <CaretDownIcon
          size={9}
          style="flex-shrink:0;opacity:0.6;transition:transform 150ms ease;transform:rotate({gapsOpen
            ? 0
            : -90}deg)"
        />
        <span class="tabular-nums"
          >{gapSegments} {gapSegments === 1 ? "gap" : "gaps"} · {formatDuration(gapMs)}</span
        >
      </button>
    {/if}
  </div>

  {#if reading.id === "kind" && gapsOpen && trace.gapSummaries.length > 0}
    <div class="flex flex-col gap-1 border-t border-[var(--hairline)] pt-2">
      <p class="m-0 max-w-[70ch] text-muted-foreground text-pretty">
        These rows locate time outside recorded spans. They do not establish its cause.
      </p>
      {#each trace.gapSummaries as gap (gap.category)}
        <div class="flex items-baseline gap-3 text-muted-foreground" title={gap.description}>
          <span class="min-w-0 flex-1 truncate">{gap.label}</span>
          <span class="shrink-0 tabular-nums">×{gap.segments}</span>
          <span class="w-9 shrink-0 text-right tabular-nums">{formatPercent(gap.share)}</span>
          <span class="w-12 shrink-0 text-right tabular-nums text-foreground"
            >{formatDuration(gap.ms)}</span
          >
        </div>
      {/each}
    </div>
  {/if}

  {#if trace.deniedPermissions.length > 0}
    <div
      class="flex flex-col gap-0.5 border-l-2 pl-2.5"
      style="border-color:color-mix(in oklch, var(--warning) 55%, transparent)"
    >
      <span style="color:var(--warning)"
        >{trace.deniedPermissions.length === 1
          ? "Permission denied"
          : `${trace.deniedPermissions.length} permissions denied`}</span
      >
      {#each trace.deniedPermissions as denial (denial.spanId)}
        <span class="text-muted-foreground">
          {denial.name}{#if spanDetailLabel(denial)}
            — {spanDetailLabel(denial)}{/if} · waited {formatDuration(denial.durationMs)}
        </span>
      {/each}
    </div>
  {/if}
</div>
