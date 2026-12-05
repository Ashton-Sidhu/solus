<script lang="ts">
  import { formatDuration, formatPercent } from "./lib/format";
  import type { ToolTotal } from "./lib/waterfall";

  interface Props {
    totals: ToolTotal[];
  }

  let { totals }: Props = $props();

  const visible = $derived(totals.slice(0, 5));
</script>

{#if visible.length > 0}
  <section
    class="flex flex-col overflow-hidden rounded-xl bg-card shadow-[shadow:var(--insights-card-shadow)]"
    aria-label="Longest tool calls"
  >
    <header class="mt-2 flex h-7 shrink-0 items-baseline gap-2 pr-3 pl-4">
      <h2 class="m-0 text-insights-summary font-medium">Longest tool calls</h2>
      <span class="text-insights-chrome tabular-nums text-muted-foreground"
        >{totals.length}</span
      >
    </header>

    <div class="flex flex-col gap-px px-2 pb-2">
      {#each visible as total (total.tool)}
        <div
          class="flex h-6 items-center gap-2 rounded-md px-2 text-insights-summary transition-colors hover:bg-[var(--wash-1)]"
          title="{total.tool} · ×{total.calls} · {formatDuration(total.ms)} · {formatPercent(
            total.share,
          )} of the turn"
        >
          <span class="min-w-0 flex-1 truncate select-text">{total.tool}</span>
          <span class="shrink-0 text-insights-chrome text-muted-foreground tabular-nums">×{total.calls}</span>
          <span class="w-8 shrink-0 text-right text-insights-chrome text-muted-foreground tabular-nums"
            >{formatPercent(total.share)}</span
          >
          <span class="w-11 shrink-0 text-right text-insights-chrome tabular-nums select-text"
            >{formatDuration(total.ms)}</span
          >
        </div>
      {/each}
    </div>
  </section>
{/if}
