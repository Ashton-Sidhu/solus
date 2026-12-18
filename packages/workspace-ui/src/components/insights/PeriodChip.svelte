<script lang="ts">
  import { X as ClearIcon } from "@lucide/svelte";
  import { formatPeriod } from "./lib/format";
  import type { TimeSelection } from "./lib/volume";

  let { period, onClear }: { period: TimeSelection; onClear: () => void } = $props();
</script>

<button
  type="button"
  class="group flex h-7 min-w-0 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--wash-2)] pr-2 pl-3 text-insights-table tabular-nums outline-none transition-colors hover:bg-[var(--wash-3)] focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10"
  title="Show the full range (Esc)"
  aria-label="{formatPeriod(period.from, period.to)}. Show the full range"
  onclick={onClear}
>
  {formatPeriod(period.from, period.to)}
  <ClearIcon class="size-3.5 text-muted-foreground transition-colors group-hover:text-foreground" strokeWidth={1.5} aria-hidden="true" />
</button>
