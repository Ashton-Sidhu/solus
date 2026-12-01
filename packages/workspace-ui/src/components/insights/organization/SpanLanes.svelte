<script lang="ts">
  import { formatDuration } from "../lib/format";
  import { axisTicks, spanLane } from "../lib/organization-insights";
  import { visibleRows, type TraceView } from "../lib/waterfall";

  /**
   * One turn's spans on one time axis: the span's name, its bar at its real start
   * and length, and its duration. The selected span reads in the accent color.
   * Solus's own internal steps stay off the lanes, as on the This machine waterfall.
   */
  interface Props {
    view: TraceView;
    selectedSpanId?: string | null;
    onSelect?: (spanId: string) => void;
  }

  let { view, selectedSpanId = null, onSelect }: Props = $props();
  const rows = $derived(visibleRows(view.rows, false, selectedSpanId));
  const ticks = $derived(axisTicks(view.totalMs));
</script>

<div class="flex min-w-0 flex-col" role={onSelect ? "listbox" : "list"} aria-label="Spans">
  <div class="flex h-7 shrink-0 items-center gap-3 border-b border-(--hairline-strong)">
    <span class="w-50 shrink-0 text-[12px] leading-4 text-muted-foreground @max-[36rem]:w-32">Span</span>
    <span class="flex min-w-0 flex-1 justify-between font-mono text-[11px] leading-3.5 text-muted-foreground">
      {#each ticks as tick, index (index)}<span>{tick}</span>{/each}
    </span>
    <span class="w-13 shrink-0"></span>
  </div>
  {#each rows as row (row.spanId)}
    {@const lane = spanLane(row)}
    {@const selected = row.spanId === selectedSpanId}
    <svelte:element
      this={onSelect ? "button" : "div"}
      type={onSelect ? "button" : undefined}
      role={onSelect ? "option" : "listitem"}
      aria-selected={onSelect ? selected : undefined}
      class={[
        "flex h-9 w-full shrink-0 items-center gap-3 border-b border-(--hairline) text-left outline-none",
        onSelect && "cursor-pointer hover:bg-(--wash-1) focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        selected && "rounded-md bg-(--solus-accent-soft) hover:bg-(--solus-accent-soft)",
      ]}
      title={row.title}
      onclick={onSelect ? () => onSelect(row.spanId) : undefined}
    >
      <span class="flex w-50 min-w-0 shrink-0 items-center gap-2 overflow-hidden @max-[36rem]:w-32" style:padding-left="{Math.min(row.depth, 3) * 16}px">
        <span
          class={[
            "size-2 shrink-0 rounded-[2px]",
            selected ? "bg-(--solus-accent)" : row.depth === 0 ? "bg-foreground" : lane.isTool ? "bg-(--solus-surface-secondary)" : "bg-(--solus-text-secondary)",
          ]}
        ></span>
        <span
          class={[
            "truncate leading-4",
            lane.isTool ? "font-mono text-[12px]" : "text-[13px]",
            row.depth === 0 || selected ? "font-medium text-foreground" : "text-(--solus-text-secondary)",
          ]}>{lane.name}</span
        >
        {#if lane.detail}
          <span class="truncate text-[12px] leading-4 text-muted-foreground">{lane.detail}</span>
        {/if}
      </span>
      <span class="relative h-2 min-w-0 flex-1">
        <span
          class={[
            "absolute top-0 h-2 min-w-px rounded-[2px]",
            selected ? "bg-(--solus-accent)" : row.depth === 0 ? "bg-foreground" : lane.isTool ? "bg-(--solus-surface-secondary)" : "bg-(--solus-text-secondary)",
          ]}
          style:left="{row.left}%"
          style:width="{row.width}%"
        ></span>
      </span>
      <span
        class={[
          "w-13 shrink-0 text-right font-mono text-[12px] leading-4",
          row.depth === 0 || selected ? "font-medium text-foreground" : "text-(--solus-text-secondary)",
        ]}>{formatDuration(row.durationMs)}</span
      >
    </svelte:element>
  {/each}
</div>
