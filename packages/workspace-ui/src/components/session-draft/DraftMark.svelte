<script lang="ts">
  import type { SkyScene } from "../../lib/sky-scene";
  import { getDraftMarkSpan } from "./lib/draft-mark-span.svelte";

  let { scene, placement = "pane" }: { scene: SkyScene; placement?: "pane" | "rail" } = $props();

  const span = getDraftMarkSpan();
</script>

{#if placement === "pane"}
  <div
    class="pointer-events-none absolute inset-0 overflow-hidden"
    aria-hidden="true"
    {@attach (element) => span?.attachPane(element)}
  >
    <div
      class="draft-mark absolute"
      style:left="{span?.paneBox?.left ?? 0}px"
      style:top="{span?.paneBox?.top ?? 0}px"
      style:width={span?.paneBox ? `${span.paneBox.width}px` : "100%"}
      style:height={span?.paneBox ? `${span.paneBox.height}px` : "100%"}
    >
      <div class="draft-mark-art absolute inset-y-0 left-0" data-scene={scene}></div>
    </div>
  </div>
{:else}
  <div
    class="pointer-events-none absolute inset-0"
    aria-hidden="true"
    {@attach (element) => span?.attachRail(element)}
  >
    {#if span?.railBox}
      <div
        class="draft-mark absolute"
        style:left="{span.railBox.left}px"
        style:top="{span.railBox.top}px"
        style:width="{span.railBox.width}px"
        style:height="{span.railBox.height}px"
      >
        <div class="draft-mark-art absolute inset-y-0 left-0" data-scene={scene}></div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .draft-mark {
    container-type: size;
  }

  .draft-mark-art {
    --draft-mark-size: clamp(17rem, min(43cqw, 56cqh), 49rem);
    --draft-mark-bleed: calc(var(--draft-mark-size) * (0.083 + 1 / 18));
    right: calc(0px - var(--draft-mark-bleed));
    transition:
      --draft-mark-near var(--solus-sky-fade) ease-in-out,
      --draft-mark-far var(--solus-sky-fade) ease-in-out;
    background:
      linear-gradient(to right, var(--draft-mark-near) 15%, var(--draft-mark-far) 85%)
        0 0 / calc(100% - var(--draft-mark-bleed)) 100% no-repeat,
      linear-gradient(var(--draft-mark-far), var(--draft-mark-far))
        right 0 top 0 / var(--draft-mark-bleed) 100% no-repeat;
    mask-image:
      linear-gradient(to bottom, transparent, black 3rem),
      url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 13.856'%3E%3Ccircle r='1.7'/%3E%3Ccircle cx='8' r='1.7'/%3E%3Ccircle cx='4' cy='6.928' r='1.7'/%3E%3Ccircle cy='13.856' r='1.7'/%3E%3Ccircle cx='8' cy='13.856' r='1.7'/%3E%3C/svg%3E"),
      url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='-1 -1 20 20'%3E%3Ccircle cx='9' cy='9' r='4.8'/%3E%3Cg fill='none' stroke='%23000' stroke-width='1.7' stroke-linecap='round'%3E%3Cpath d='M9,1 A8,8 0 0 1 17,9'/%3E%3Cpath d='M15.72,14.44 A8,8 0 0 1 6.44,16.68'/%3E%3Cpath d='M2.28,14.44 A8,8 0 0 1 1,6.44'/%3E%3C/g%3E%3C/svg%3E");
    mask-size:
      auto,
      0.5rem 0.866rem,
      calc(var(--draft-mark-size) * 20 / 18) calc(var(--draft-mark-size) * 20 / 18);
    mask-position:
      0 0,
      0 0,
      right 0 bottom calc(var(--draft-mark-size) * (-0.13 - 1 / 18));
    mask-repeat: no-repeat, repeat, no-repeat;
    mask-composite: intersect, intersect, add;
  }

  .draft-mark-art[data-scene="dawn"] {
    --draft-mark-near: color-mix(in oklch, #d97757 50%, transparent);
    --draft-mark-far: color-mix(in oklch, #d4af6a 50%, transparent);
  }

  .draft-mark-art[data-scene="day"] {
    --draft-mark-near: color-mix(in oklch, #d4af6a 50%, transparent);
    --draft-mark-far: color-mix(in oklch, #7fb2e5 50%, transparent);
  }

  .draft-mark-art[data-scene="dusk"] {
    --draft-mark-near: color-mix(in oklch, #7b5ea7 50%, transparent);
    --draft-mark-far: color-mix(in oklch, #e07a4f 50%, transparent);
  }

  .draft-mark-art[data-scene="night"] {
    --draft-mark-near: color-mix(in oklch, #4c5bd4 50%, transparent);
    --draft-mark-far: color-mix(in oklch, #7b5ea7 50%, transparent);
  }

  :global([data-gradient-theme]) .draft-mark-art[data-scene] {
    --draft-mark-near: color-mix(in oklch, var(--solus-info) 50%, transparent);
    --draft-mark-far: color-mix(in oklch, var(--solus-accent) 50%, transparent);
  }
</style>
