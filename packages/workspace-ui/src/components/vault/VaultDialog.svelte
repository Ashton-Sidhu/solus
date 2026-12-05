<script lang="ts">
  /** The shell of each Vault dialog, as `IntegrationDialog`: a title and one
   *  line, then the content. It opens on the first field of the content, not on
   *  the close button. Closing gives focus back to the control that opened it. */
  import type { Snippet } from "svelte";
  import { Dialog } from "bits-ui";
  import { X } from "@lucide/svelte";
  import { Button } from "../ui/button";

  interface Props {
    isOpen: boolean;
    title: string;
    description: string;
    /** Runs when the person closes the dialog, before it animates out. */
    onClose?: () => void;
    /** A wider dialog for a list. */
    wide?: boolean;
    children: Snippet;
  }

  let { isOpen = $bindable(), title, description, onClose, wide = false, children }: Props = $props();
  let contentEl = $state<HTMLElement | null>(null);

  function focusFirstField(event: Event) {
    const field = contentEl?.querySelector<HTMLElement>("[data-dialog-start]") ?? contentEl?.querySelector<HTMLElement>("form input, form button, input");
    if (!field) return;
    event.preventDefault();
    field.focus();
  }
</script>

<Dialog.Root bind:open={isOpen} onOpenChange={(open) => { if (!open) onClose?.(); }}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none" />
    <Dialog.Content
      bind:ref={contentEl}
      onOpenAutoFocus={focusFirstField}
      class="text-workspace-chrome fixed inset-0 z-[10001] m-auto flex h-fit max-h-[calc(100dvh-2rem)] {wide ? 'w-[min(36rem,calc(100vw-2rem))]' : 'w-[min(30rem,calc(100vw-2rem))]'} flex-col gap-5 overflow-y-auto rounded-2xl bg-(--solus-popover-bg) p-6 shadow-(--solus-popover-shadow) duration-150 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none"
    >
      <Dialog.Close>
        {#snippet child({ props })}
          <Button {...props} variant="ghost" size="icon-sm" class="absolute top-4 right-4 text-muted-foreground pointer-coarse:tap-area" aria-label="Close"><X size={16} /></Button>
        {/snippet}
      </Dialog.Close>
      <div class="flex flex-col gap-1 pr-8">
        <Dialog.Title class="font-medium text-foreground">{title}</Dialog.Title>
        <Dialog.Description class="text-pretty text-(--solus-text-secondary)">{description}</Dialog.Description>
      </div>
      {@render children()}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
