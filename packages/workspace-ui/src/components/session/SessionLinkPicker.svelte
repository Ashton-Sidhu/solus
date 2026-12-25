<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import * as Command from "../ui/command";
  import { MenuSearch } from "../ui/menu";

  interface Props {
    title: string;
    placeholder: string;
    query: string;
    onClose: () => void;
    children: Snippet;
  }

  let { title, placeholder, query = $bindable(), onClose, children }: Props = $props();
  let dialogEl = $state<HTMLDivElement | null>(null);

  onMount(() => {
    dialogEl?.querySelector<HTMLInputElement>("input")?.focus();
  });

  useScope("modal-dialog", { exclusive: true, pre: true });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  data-solus-ui
  class="pointer-events-auto fixed inset-0 z-[10008] flex items-start justify-center modal-backdrop pt-[18vh]"
  role="presentation"
  onclick={(e) => {
    if (e.target === e.currentTarget) onClose();
  }}
  onkeydown={(e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    }
  }}
>
  <div
    bind:this={dialogEl}
    class="menu-surface flex w-[min(28rem,calc(100vw-2rem))] flex-col rounded-2xl bg-(--solus-menu-bg) text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)]"
    role="dialog"
    aria-label={title}
    aria-modal="true"
  >
    <div class="px-3.5 pt-3 pb-1 font-medium">{title}</div>
    <Command.Root shouldFilter={false}>
      <MenuSearch bind:value={query} {placeholder} />
      <Command.List class="max-h-[min(20rem,calc(80vh-5rem))] overflow-y-auto p-1.5">
        {@render children()}
      </Command.List>
    </Command.Root>
  </div>
</div>
