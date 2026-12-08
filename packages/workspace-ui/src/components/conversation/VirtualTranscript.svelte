<script lang="ts">
  import { transcriptPaintProfiler } from "../../lib/mount-timing";
  import { startupTranscript } from "../../contexts/workspace/startup-transcript";
  import { untrack, type Snippet } from "svelte";
  import type { Turn } from "./lib/turns";
  import { userBurstAt, type UserBurst } from "./lib/user-burst";
  import { estimateTurnHeight } from "./lib/transcript-geometry";
  import { TranscriptVirtualizer } from "./lib/transcript-virtualizer.svelte";

  let { tabId, turns, reservedTurn, scrollElement, active, paintReady = true, followingEnd = () => false, element = $bindable(null), virtualizer, children }: {
    tabId: string;
    turns: Turn[];
    reservedTurn?: { key: string; minHeight: string };
    scrollElement: HTMLElement | null;
    active: boolean;
    paintReady?: boolean;
    followingEnd?: () => boolean;
    element?: HTMLDivElement | null;
    virtualizer: TranscriptVirtualizer;
    children: Snippet<[Turn, number, UserBurst]>;
  } = $props();

  const observeProfilePaint = transcriptPaintProfiler();
  const hasVisibleRows = $derived(active && paintReady && slots.length > 0);
  $effect(() => {
    if (hasVisibleRows) return observeProfilePaint(tabId);
  });

  $effect.pre(() => {
    const keys = turns.map((turn) => turn.id);
    const estimates = turns.map(estimateTurnHeight);
    untrack(() => virtualizer.setKeys(keys, estimates));
  });
  $effect(() => {
    const scroll = scrollElement;
    const content = element;
    if (scroll && content && active) return untrack(() => virtualizer.connect(scroll, content, followingEnd));
  });
  const slots = $derived.by(() => {
    void virtualizer.revision;
    return virtualizer.geometry.slots(virtualizer.range, virtualizer.pinnedKeys);
  });
  const trailingSpace = $derived.by(() => {
    void virtualizer.revision;
    const last = slots.at(-1);
    return virtualizer.geometry.total - (last ? virtualizer.geometry.offsets[last.index + 1] : 0);
  });
  const totalHeight = $derived.by(() => {
    void virtualizer.revision;
    return virtualizer.geometry.total;
  });
  $effect(() => {
    if (hasVisibleRows) return startupTranscript.observePaint(tabId);
  });
  $effect(() => {
    void slots;
    void trailingSpace;
    untrack(() => virtualizer.rendered());
  });
</script>

<div bind:this={element} class="relative messages-list cv-list" style="overflow-anchor:none" style:min-height="{totalHeight}px">
  {#each slots as slot (slot.key)}
    <div aria-hidden="true" style:height="{slot.space}px"></div>
    {@const burst = userBurstAt(turns, slot.index)}
    <div use:virtualizer.row={slot.key} data-slot="transcript-turn" data-transcript-turn-id={slot.key} class="virtual-turn flow-root {burst.groupedWithNext ? '' : 'pb-4'}" style:min-height={slot.key === reservedTurn?.key ? reservedTurn.minHeight : undefined}>
      <div class="space-y-2 @max-[30rem]/pane:space-y-3">
        {#if turns[slot.index]}
          {@render children(turns[slot.index], slot.index, burst)}
        {/if}
      </div>
    </div>
  {/each}
  <div aria-hidden="true" style:height="{trailingSpace}px"></div>
</div>
