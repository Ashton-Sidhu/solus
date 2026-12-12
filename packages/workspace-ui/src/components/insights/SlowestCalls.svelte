<script lang="ts">
  import { formatDuration } from "./lib/format";
  import type { SlowCall } from "./lib/tool-usage";

  let { calls, onOpenTurn }: { calls: SlowCall[]; onOpenTurn: (traceId: string, spanId?: string | null) => void } = $props();
</script>

<section class="min-w-0">
  <h3 class="pb-1.5 text-workspace-chrome font-medium">The slowest calls</h3>
  <ul class="flex flex-col">
    {#each calls as call (call.spanId)}
      <li>
        <button
          type="button"
          class="-mx-2.5 grid h-8 w-[calc(100%+1.25rem)] cursor-pointer grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_4.5rem] items-center gap-x-4 overflow-hidden rounded-lg px-2.5 text-left text-insights-table outline-none hover:bg-[var(--wash-1)] focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 @max-[34rem]:grid-cols-[minmax(0,1fr)_4.5rem]"
          title="Open its turn at this step"
          onclick={() => onOpenTurn(call.traceId, call.spanId)}
        >
          <span class="truncate {call.isCode ? 'font-mono text-insights-chrome' : ''}">{call.text}</span>
          <span class="truncate text-muted-foreground @max-[34rem]:hidden">{call.turnTitle ?? ""}</span>
          <span class="text-right tabular-nums">{formatDuration(call.durationMs)}</span>
        </button>
      </li>
    {/each}
  </ul>
</section>
