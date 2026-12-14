<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as Command from "../ui/command";
  import * as Popover from "../ui/popover";
  import { MenuSearch } from "../ui/menu";

  interface Props {
    title: string;
    placeholder: string;
    query: string;
    onClose: () => void;
    anchor?: HTMLElement | null;
    children: Snippet;
  }

  let { title, placeholder, query = $bindable(), onClose, anchor = null, children }: Props = $props();
  let dialogEl = $state<HTMLDivElement | null>(null);

  onMount(() => {
    dialogEl?.querySelector<HTMLInputElement>("input")?.focus();
  });

  useScope("modal-dialog", { exclusive: true, pre: true, active: () => !anchor });
</script>

{#snippet content()}
  <div class="px-3.5 pt-3 pb-1 font-medium">{title}</div>
  <Command.Root shouldFilter={false}>
    <MenuSearch bind:value={query} {placeholder} />
    <Command.List class="max-h-[min(20rem,calc(80vh-5rem))] overflow-y-auto p-1.5">
      {@render children()}
    </Command.List>
  </Command.Root>
{/snippet}

{#if anchor}
  <Popover.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Popover.Content
      data-solus-ui
      bind:ref={dialogEl}
      customAnchor={anchor}
      side="bottom"
      align="end"
      sideOffset={8}
      collisionPadding={8}
      aria-label={title}
      onEscapeKeydown={(event) => event.stopPropagation()}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        requestInputFocus();
      }}
      class="menu-surface z-[10008] w-[min(24rem,calc(100vw-1rem))] gap-0 rounded-2xl bg-(--solus-menu-bg) p-0 text-workspace-chrome shadow-[shadow:var(--solus-menu-shadow)] ring-0"
    >
      {@render content()}
    </Popover.Content>
  </Popover.Root>
{:else}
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
      {@render content()}
    </div>
  </div>
{/if}
