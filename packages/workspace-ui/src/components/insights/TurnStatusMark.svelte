<script lang="ts">
  import DotMatrix from "../ui/DotMatrix.svelte";
  import type { TurnStatusMark } from "./lib/turn-status";

  /** A turn's status mark at the start of its row: the sidebar's own marks, named for a reader. */
  let { mark }: { mark: TurnStatusMark } = $props();
  const Icon = $derived(mark.visual.kind === "glyph" ? mark.visual.component : null);
</script>

<span
  class="flex size-4 shrink-0 items-center justify-center"
  style:color={mark.visual.color}
  role="img"
  aria-label={mark.label}
  title={mark.label}
  data-turn-status={mark.label}
>
  {#if mark.visual.kind === "dot"}
    <DotMatrix mark={mark.visual.mark} />
  {:else if Icon}
    <Icon size={14} strokeWidth={2.25} class="size-3.5" aria-hidden="true" />
  {/if}
</span>
