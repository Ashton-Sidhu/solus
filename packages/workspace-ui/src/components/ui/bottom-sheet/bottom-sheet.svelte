<script lang="ts">
  import { useScope } from "../../../lib/keybindings/use-keybinding.svelte";
  import type { Snippet } from "svelte";
  import { portal } from "../../portal";

  interface Props {
    label: string;
    onClose: () => void;
    header?: Snippet;
    footer?: Snippet;
    portalTarget?: HTMLElement | null;
    children: Snippet;
  }
  let { label, onClose, header, footer, portalTarget = null, children }: Props = $props();
  const mountIn = $derived(portalTarget ?? document.body);

  useScope("modal-dialog", { exclusive: true, pre: true });
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key !== "Escape") return;
    // Claimed before the page behind it can read the same key as "close the
    // page": the topmost surface owns Escape.
    event.stopPropagation();
    onClose();
  }}
/>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  use:portal={mountIn}
  class="no-drag pointer-events-auto fixed inset-0 z-[210] modal-backdrop"
  onclick={onClose}
></div>

<div
  use:portal={mountIn}
  class="bottom-sheet no-drag text-chrome-dense pointer-events-auto fixed inset-x-0 bottom-0 z-[211] flex max-h-[82dvh] flex-col rounded-t-[26px] bg-background text-left shadow-[shadow:0_0_0_0.5px_var(--hairline-strong),0_-20px_50px_-18px_rgba(0,0,0,0.5)]"
  role="dialog"
  aria-modal="true"
  aria-label={label}
>
  <div class="flex shrink-0 justify-center pt-[9px] pb-[3px]" aria-hidden="true">
    <span class="h-1 w-[38px] rounded-full bg-foreground opacity-20"></span>
  </div>

  {#if header}
    <div class="shrink-0 px-[18px] pt-1.5 pb-2">
      {@render header()}
    </div>
  {/if}

  <div
    class="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-[14px] [-webkit-overflow-scrolling:touch] {header
      ? ''
      : 'pt-1.5'} {footer ? '' : 'pb-[max(1rem,env(safe-area-inset-bottom,0px))]'}"
  >
    {@render children()}
  </div>

  {#if footer}
    <div
      class="shrink-0 px-[14px] pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))]"
    >
      {@render footer()}
    </div>
  {/if}
</div>

<style>
  .bottom-sheet {
    animation: bottom-sheet-rise 0.28s cubic-bezier(0.32, 0.72, 0, 1);
  }

  @keyframes bottom-sheet-rise {
    from {
      transform: translateY(100%);
    }
    to {
      transform: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .bottom-sheet {
      animation: none;
    }
  }
</style>
