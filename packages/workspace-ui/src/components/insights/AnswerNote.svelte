<script lang="ts">
  import { ArrowLeft as BackIcon } from "@lucide/svelte";

  interface Props {
    note: string;
    onBack: () => void;
  }

  let { note, onBack }: Props = $props();
</script>

<p class="flex shrink-0 flex-wrap items-center gap-x-2 pb-2.5 text-insights-table text-muted-foreground">
  <button
    type="button"
    class="-ml-1.5 flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-1.5 text-foreground outline-none transition-colors hover:bg-[var(--wash-1)] focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10"
    onclick={onBack}
  >
    <BackIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
    All turns
  </button>
  <span class="tabular-nums" aria-live="polite">{note}</span>
</p>
