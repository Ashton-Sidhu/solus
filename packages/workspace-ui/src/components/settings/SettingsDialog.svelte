<script lang="ts">
  import { untrack } from "svelte";
  import { settingsSection } from "./lib/settings-section-loaders";
  import { Dialog } from "bits-ui";
  import { getWorkspaceContext } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import SettingsPageSkeleton from "./SettingsPageSkeleton.svelte";
  import { toastSurface } from "../ui/sonner/toast-surface.svelte";
  import ActionConfirm from "../ui/ActionConfirm.svelte";
  import { dropUnsavedSettings, unsavedSettingLabels } from "./lib/unsaved-settings";
  import { ModalResizeHandles, ResizableModal } from "../ui/modal-resize";

  const session = getWorkspaceContext();
  const firstSection = Promise.resolve(settingsSection(untrack(() => session.settingsTab))).catch(() => {});
  const page = Promise.all([import("./SettingsPage.svelte"), firstSection]).then(([loaded]) => loaded);
  let content = $state<HTMLDivElement | null>(null);
  let open = $state(true);
  const resizable = new ResizableModal("settings");
  useScope("settings-dialog", { exclusive: true, pre: true });

  let unsavedLabels = $state.raw<string[]>([]);
  let isAskingDiscard = $state(false);

  function close() {
    unsavedLabels = unsavedSettingLabels();
    if (unsavedLabels.length > 0) isAskingDiscard = true;
    else open = false;
  }

  function discard() {
    dropUnsavedSettings();
    open = false;
  }
</script>

<Dialog.Root bind:open={() => open, (isOpen) => { if (!isOpen) close(); }} onOpenChangeComplete={(isOpen) => { if (!isOpen) session.router.close("settings"); }}>
  <Dialog.Portal>
    <Dialog.Overlay onclick={close} class="fixed inset-0 z-[10000] modal-backdrop duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none" />
    <Dialog.Content
      bind:ref={content}
      {@attach (element) => toastSurface.attach(element)}
      aria-label="Settings"
      data-solus-ui
      data-settings-dialog
      onOpenAutoFocus={(event) => { event.preventDefault(); content?.focus(); }}
      onCloseAutoFocus={(event) => { event.preventDefault(); requestInputFocus(); }}
      class="no-drag pointer-events-none! fixed inset-0 z-[10000] outline-none duration-150 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none"
    >

      <div class="@container/pane pointer-events-auto fixed top-1/2 left-1/2 flex h-[min(87.5rem,94dvh)] w-[min(114rem,96%)] min-w-0 -translate-1/2 overflow-hidden rounded-2xl border border-border bg-background text-foreground shadow-2xl dark:shadow-none [--solus-page-top-inset:0px]" style={resizable.style}>
        <Dialog.Title class="sr-only">Settings</Dialog.Title>
        <Dialog.Description class="sr-only">Change Solus settings. Close to return to your workspace.</Dialog.Description>
        {#await page}
          <SettingsPageSkeleton />
        {:then loaded}
          <loaded.default onClose={close} />
        {:catch}
          <div class="flex flex-1 flex-col items-center justify-center gap-4 p-6">
            <p role="alert">Could not load settings. Close and try again.</p>
            <button type="button" class="rounded-lg border border-border px-3 py-2 text-workspace-chrome" onclick={close}>Close settings</button>
          </div>
        {/await}
        <ModalResizeHandles modal={resizable} label="Resize settings" />
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<ActionConfirm
  bind:open={isAskingDiscard}
  isOverModal
  title="Discard unsaved text?"
  description="You did not save: {unsavedLabels.join(', ')}."
  confirmLabel="Discard"
  onConfirm={discard}
  onClosed={() => { if (open) content?.focus(); else requestInputFocus(); }}
/>
