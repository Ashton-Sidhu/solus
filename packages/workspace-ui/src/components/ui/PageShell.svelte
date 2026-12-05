<script lang="ts">
  import type { Snippet } from "svelte";
  import { X as XIcon } from "@lucide/svelte";
  import { PAGE_ICON_BTN } from "../../lib/page-chrome";
  import FramePanelButton from "../layout/FramePanelButton.svelte";
  import { getOuterScrollbarContext } from "../layout/lib/outer-scrollbar.context";

  interface Props {
    onClose?: () => void;
    leading?: Snippet;
    trailing?: Snippet;
    contentClass?: string;
    children: Snippet;
  }
  let { onClose, leading, trailing, contentClass, children }: Props = $props();
  const outerScrollbar = getOuterScrollbarContext();
  let scrollElement = $state<HTMLDivElement | null>(null);

  $effect(() => {
    if (!outerScrollbar || !scrollElement) return;
    return outerScrollbar.register(scrollElement);
  });
</script>

{#if leading}
  <div class="absolute left-[max(0.625rem,var(--solus-chrome-lead-inset,0px))] top-2.5 z-10 flex items-center gap-1">
    {@render leading()}
  </div>
{/if}
<div class="no-drag pointer-events-auto absolute right-2.5 top-2.5 z-10 flex items-center gap-1">
  {#if trailing}{@render trailing()}{/if}
  <FramePanelButton variant="projectPanel" />
  {#if onClose}
    <button type="button" class={PAGE_ICON_BTN} onclick={onClose} aria-label="Close">
      <XIcon size={16} />
    </button>
  {/if}
</div>

<div
  bind:this={scrollElement}
  class="min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
  class:outer-scroll-source={!!outerScrollbar}
>
  <div
    class={contentClass ??
      "mx-auto w-full max-w-[72rem] px-8 pb-12 pt-10 @min-[90rem]:max-w-[82rem] @min-[110rem]:max-w-[94rem] @max-[44rem]:px-5 @max-[44rem]:pt-9 @max-[34rem]:px-4"}
  >
    {@render children()}
  </div>
</div>
