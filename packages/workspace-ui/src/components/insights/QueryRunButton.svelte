<script lang="ts">
  import { ArrowRight as RunIcon, LoaderCircle as RunningIcon } from "@lucide/svelte";

  let { canRun, running = false, shortcut = "Enter", onRun }: {
    canRun: boolean;
    running?: boolean;
    shortcut?: string;
    onRun: () => void;
  } = $props();
</script>

<button
  type="button"
  class="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-(--primary) text-(--primary-foreground) outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-30 pointer-coarse:size-10"
  disabled={!canRun}
  onclick={onRun}
  title="Run ({shortcut})"
  aria-label="Run the query"
>
  {#if running}
    <RunningIcon class="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
  {:else}
    <RunIcon class="size-4" strokeWidth={1.75} aria-hidden="true" />
  {/if}
</button>
