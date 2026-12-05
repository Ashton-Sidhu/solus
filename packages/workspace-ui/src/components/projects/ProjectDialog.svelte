<script lang="ts">
  import type { Snippet } from "svelte";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";

  interface Props {
    title: string;
    onClose: () => void;
    wide?: boolean;
    children: Snippet;
    footer?: Snippet;
  }
  let { title, onClose, wide = false, children, footer }: Props = $props();

  const titleId = $props.id();
  useScope("modal-dialog", { exclusive: true, pre: true });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  data-solus-ui
  class="modal-backdrop pointer-events-auto fixed inset-0 z-[10008] flex items-start justify-center overflow-y-auto px-4 pt-[12vh] pb-8"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}
  onkeydown={(event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  }}
>
  <div
    class="flex {wide ? 'w-[min(34rem,calc(100vw-2rem))]' : 'w-[min(26rem,calc(100vw-2rem))]'} flex-col gap-4 rounded-2xl border-[0.0625rem] border-(--solus-popover-border) bg-(--solus-popover-bg) p-5 text-workspace-chrome text-foreground shadow-[var(--solus-popover-shadow)]"
    role="dialog"
    aria-modal="true"
    aria-labelledby={titleId}
  >
    <h2 id={titleId} class="m-0 text-[length:calc(var(--text-workspace-chrome)+2px)] font-semibold">{title}</h2>
    {@render children()}
    {#if footer}{@render footer()}{/if}
  </div>
</div>
