<script lang="ts">
  import { ArrowDown as SortIcon } from "@lucide/svelte";
  import { durationScale, scaledDuration } from "./lib/duration-plot";
  import { formatDuration, formatRoundDuration } from "./lib/format";
  import { sortUsage, type UsageGrouping, type UsageRow, type UsageSortKey } from "./lib/tool-usage";

  interface Props {
    rows: UsageRow[];
    grouping: UsageGrouping;
    selectedKey: string | null;
    onSelect: (key: string) => void;
  }

  let { rows, grouping, selectedKey, onSelect }: Props = $props();

  const FIRST_ROWS = 12;
  const NOUNS = {
    tool: { one: "Tool", all: "tools" },
    model: { one: "Model", all: "models" },
    project: { one: "Project", all: "projects" },
  } as const satisfies Record<UsageGrouping, { one: string; all: string }>;

  let sortKey = $state<UsageSortKey>("totalMs");
  let showsAll = $state(false);
  let list = $state<HTMLElement | null>(null);

  const sorted = $derived(sortUsage(rows, sortKey));
  const visible = $derived(showsAll ? sorted : sorted.slice(0, FIRST_ROWS));
  const scale = $derived(durationScale(visible));
  const largestTotal = $derived(Math.max(1, ...rows.map((row) => row.totalMs)));

  function moveSelection(event: KeyboardEvent): void {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = [...(list?.querySelectorAll<HTMLElement>("[data-usage-row]") ?? [])];
    const next = buttons.findIndex((button) => button === document.activeElement) + (event.key === "ArrowDown" ? 1 : -1);
    if (!buttons[next]) return;
    event.preventDefault();
    buttons[next].focus();
    onSelect(visible[next].key);
  }
</script>

{#snippet head(key: UsageSortKey, label: string, className: string)}
  <button
    type="button"
    class="-mr-1 flex h-7 cursor-pointer items-center justify-end gap-1 rounded-md px-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring {sortKey === key ? 'text-foreground' : ''} {className}"
    aria-pressed={sortKey === key}
    title="Sort by {label.toLowerCase()}"
    onclick={() => (sortKey = key)}
  >
    {label}
    {#if sortKey === key}<SortIcon class="size-3" strokeWidth={2} aria-hidden="true" />{/if}
  </button>
{/snippet}

<section class="min-w-0" aria-label="{NOUNS[grouping].all} by time">
  <div
    class="grid grid-cols-[minmax(0,1fr)_4rem_3.5rem_4.25rem_minmax(7rem,11rem)_4.5rem_5.875rem] items-center gap-x-3 pb-1 text-insights-chrome text-muted-foreground @max-[52rem]:grid-cols-[minmax(0,1fr)_4rem_3.5rem_4.25rem_4.5rem_3.5rem] @max-[34rem]:grid-cols-[minmax(0,1fr)_3.5rem_3rem_4rem]"
  >
    <span>{NOUNS[grouping].one}</span>
    {@render head("calls", "Calls", "")}
    {@render head("failed", "Failed", "")}
    {@render head("typicalMs", "Typical", "@max-[34rem]:hidden")}
    <span class="pl-1 @max-[52rem]:hidden">Typical to slowest 5%</span>
    {@render head("totalMs", "Total", "")}
    <span class="@max-[34rem]:hidden"></span>
  </div>

  <ul bind:this={list} class="flex flex-col">
    {#each visible as row (row.key)}
      {@const isSelected = row.key === selectedKey}
      {@const start = scaledDuration(row.typicalMs, scale) * 100}
      {@const end = scaledDuration(row.slowMs, scale) * 100}
      <li>
        <button
          type="button"
          data-usage-row
          class="-mx-2.5 grid h-9 w-[calc(100%+1.25rem)] cursor-pointer grid-cols-[minmax(0,1fr)_4rem_3.5rem_4.25rem_minmax(7rem,11rem)_4.5rem_5.875rem] items-center gap-x-3 rounded-lg px-2.5 text-left text-insights-table tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 @max-[52rem]:grid-cols-[minmax(0,1fr)_4rem_3.5rem_4.25rem_4.5rem_3.5rem] @max-[34rem]:grid-cols-[minmax(0,1fr)_3.5rem_3rem_4rem] {isSelected
            ? 'bg-[var(--wash-3)]'
            : 'hover:bg-[var(--wash-1)]'}"
          aria-pressed={isSelected}
          onclick={() => onSelect(row.key)}
          onkeydown={moveSelection}
        >
          <span class="flex min-w-0 items-baseline gap-2">
            <span class="truncate" title={row.label}>{row.label}</span>
            {#if row.maker}<span class="truncate text-insights-chrome text-muted-foreground">{row.maker}</span>{/if}
          </span>
          <span class="text-right">{row.calls.toLocaleString()}</span>
          <span class="text-right {row.failed === 0 ? 'text-muted-foreground' : isSelected || row.failed / row.calls >= 0.05 ? 'text-(--failure)' : ''}">{row.failed.toLocaleString()}</span>
          <span class="text-right @max-[34rem]:hidden">{formatDuration(row.typicalMs)}</span>
          <span class="relative h-full self-stretch @max-[52rem]:hidden" aria-hidden="true">
            {#each scale.ticks as tick (tick.ms)}
              <span class="absolute inset-y-0 w-px bg-(--hairline)" style="left:{scaledDuration(tick.ms, scale) * 100}%"></span>
            {/each}
            <span class="absolute top-1/2 h-0.5 -translate-y-1/2 bg-(--solus-art-4)" style="left:{start}%;width:{end - start}%"></span>
            <span class="absolute top-1/2 size-2 -translate-1/2 rounded-full bg-(--solus-art-4)" style="left:{start}%"></span>
            <span class="absolute top-1/2 h-2.5 w-0.5 -translate-1/2 bg-(--solus-art-4)" style="left:{end}%"></span>
          </span>
          <span class="text-right">{formatRoundDuration(row.totalMs)}</span>
          <span class="flex @max-[34rem]:hidden" aria-hidden="true">
            <span
              class="h-2 min-w-px {isSelected ? 'bg-(--solus-art-4)' : 'bg-[color-mix(in_oklch,var(--foreground)_28%,var(--background))]'}"
              style="width:{(row.totalMs / largestTotal) * 100}%"
            ></span>
          </span>
        </button>
      </li>
    {/each}
  </ul>

  <div
    class="grid h-6 grid-cols-[minmax(0,1fr)_4rem_3.5rem_4.25rem_minmax(7rem,11rem)_4.5rem_5.875rem] gap-x-3 text-insights-chrome tabular-nums text-muted-foreground @max-[52rem]:hidden"
    aria-hidden="true"
  >
    <span class="relative col-start-5">
      {#each scale.ticks as tick (tick.ms)}
        <span class="absolute top-1 -translate-x-1/2" style="left:{scaledDuration(tick.ms, scale) * 100}%">{tick.label}</span>
      {/each}
    </span>
  </div>

  {#if sorted.length > FIRST_ROWS}
    <button
      type="button"
      class="-mx-2 flex h-7 cursor-pointer items-center rounded-lg px-2 text-insights-table text-muted-foreground outline-none hover:bg-[var(--wash-1)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10"
      aria-expanded={showsAll}
      onclick={() => (showsAll = !showsAll)}
    >
      {showsAll ? "Show fewer" : `Show all ${sorted.length} ${NOUNS[grouping].all}`}
    </button>
  {/if}
</section>
