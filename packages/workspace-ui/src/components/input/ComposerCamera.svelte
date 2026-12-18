<script lang="ts">
  import { startCamera, capturePhoto } from "./lib/composer-camera";
  import { Dialog } from "bits-ui";
  import { Button } from "../ui/button";

  let { onPhoto, onClose }: { onPhoto: (photo: File) => void; onClose: () => void } = $props();
  let video = $state<HTMLVideoElement>();
  let ready = $state(false);
  let capturing = $state(false);
  let error = $state("");

  function preview(element: HTMLVideoElement) {
    return startCamera(element, (message) => error = message);
  }

  async function capture() {
    if (!ready || !video || capturing) return;
    capturing = true;
    const source = video;
    try {
      const photo = await capturePhoto(source);
      if (source.isConnected && !error) onPhoto(photo);
    } catch {
      error = "Could not save this photo. Close this window and try again.";
    }
  }
</script>

<Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop" />
    <Dialog.Content class="text-workspace-chrome fixed inset-0 z-[10001] m-auto flex h-fit max-h-[95dvh] w-[min(36rem,94vw)] flex-col gap-4 overflow-auto rounded-2xl bg-(--solus-popover-bg) p-4 text-foreground shadow-(--solus-popover-shadow)">
      <Dialog.Title class="font-medium">Take photo</Dialog.Title>
      <Dialog.Description class="sr-only">Take a photo to attach to this prompt.</Dialog.Description>
      {#if error}
        <p role="alert">{error}</p>
      {:else}
        <video {@attach preview} bind:this={video} muted playsinline onplaying={() => ready = true}
          class="max-h-[65dvh] w-full rounded-lg bg-black" aria-label="Camera preview"></video>
        {#if !ready}<p role="status">Opening camera…</p>{/if}
      {/if}
      <div class="flex justify-end gap-2">
        <Button variant="ghost" onclick={onClose}>Cancel</Button>
        <Button disabled={!ready || capturing || !!error} onclick={capture}>Take photo</Button>
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
