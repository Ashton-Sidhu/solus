<script lang="ts">
  import { Check, Copy, Paperclip, PanelRight, PenLine } from "@lucide/svelte";
  import { browserSnapshotLabel } from "@solus/client-core/browser-snapshot-label";
  import { getWorkspaceContext, hasWorkspaceContext } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import type { FilePreviewRequest } from "../../lib/filePreview";
  import { HostMediaUrl } from "../../lib/host-media-url.svelte";
  import MediaViewerBar from "../media/MediaViewerBar.svelte";
  import { mediaDragSource, mediaRequest } from "../media/lib/media-request";
  import { ignoreOpeningClicks } from "../media/lib/opening-click";
  import { HostVideoPlayer, VideoPlayer } from "../ui/video-player";
  import PreviewImageAttachButton from "./PreviewImageAttachButton.svelte";
  import ImageFilePreview from "./ImageFilePreview.svelte";
  import { hostPathBaseName, isAbsoluteHostPath } from "@solus/contracts/host-path";
  import { ImageGallery } from "./lib/image-gallery.svelte";
  import { copyImage } from "./lib/copy-image";
  import { Button } from "../ui/button";
  import { toastSurface } from "../ui/sonner/toast-surface.svelte";
  import { browserCaptureAttachAction } from "../browser/lib/capture-attachment";
  import { snapshotAddress, snapshotHref } from "../browser/lib/snapshot-card";
  import { isSnapshotPageOpen, openSnapshotPage } from "../browser/lib/snapshot-page";

  let { request, onclose }: { request: FilePreviewRequest; onclose: () => void } = $props();
  let dialog: HTMLDialogElement;
  const session = hasWorkspaceContext() ? getWorkspaceContext() : undefined;
  const gallery = $derived(new ImageGallery(request.gallery ?? [], request.path));
  const currentPath = $derived(gallery.path);
  const snapshot = $derived(request.snapshots?.find((item) => snapshotHref(item) === currentPath));
  const label = $derived(snapshot ? browserSnapshotLabel(snapshot) : request.imageNames?.get(currentPath) ?? (/^data:image\//i.test(currentPath) ? "Media" : hostPathBaseName(currentPath.split(/[?#]/, 1)[0]) || "Media"));
  const attachAction = $derived(session && snapshot && request.tabId
    ? browserCaptureAttachAction(session, request.source?.serverId, snapshot, request.tabId, { keepPreviewOpen: true })
    : undefined);
  const pageIsOpen = $derived(snapshot ? isSnapshotPageOpen(request.source?.serverId, snapshot) : false);
  const hostRequest = $derived(
    mediaRequest(currentPath, { ...request.source, cwd: request.source?.cwd ?? (isAbsoluteHostPath(currentPath) ? "/" : undefined) }),
  );
  const image = new HostMediaUrl(() => request.mediaKind === "video" ? null : hostRequest);
  const src = $derived(hostRequest ? image.url : currentPath);
  // While the next gallery image resolves, keep showing the last one so the viewer does not collapse and jump.
  let lastSrc: string | null = null;
  const shownSrc = $derived.by(() => {
    if (src) lastSrc = src;
    return image.hasFailed ? null : src ?? lastSrc;
  });

  function navigate(event: KeyboardEvent) {
    if (gallery.paths.length < 2 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "ArrowLeft") gallery.previous();
    else gallery.next();
  }

  function closeFromBackdrop(event: MouseEvent) {
    if (event.target instanceof Element && !event.target.closest("button, [data-viewer-part], [data-sonner-toaster]")) dialog.close();
  }

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  async function copy() {
    if (!src) return;
    try {
      await copyImage(src);
      copied = true;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copied = false), 1500);
    } catch (error) {
      toasts.error("Could not copy the image", { description: error instanceof Error ? error.message : String(error) });
    }
  }

  let isOpeningPage = $state(false);
  async function openPage(annotate: boolean) {
    if (!session || !snapshot || isOpeningPage) return;
    isOpeningPage = true;
    try {
      await openSnapshotPage(session, request.source?.serverId, snapshot, { annotate });
      dialog.close();
    } catch (error) {
      toasts.error("Could not open the captured page", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      isOpeningPage = false;
    }
  }

  $effect(() => {
    dialog.showModal();
    return () => clearTimeout(copyTimer);
  });
</script>

<dialog
  bind:this={dialog}
  {@attach ignoreOpeningClicks}
  {@attach (element) => toastSurface.attach(element)}
  aria-label={label}
  class="no-drag @container m-0 size-full max-h-none max-w-none flex-col justify-center overflow-hidden border-0 bg-transparent p-0 text-white backdrop:media-backdrop open:flex"
  {onclose}
  onkeydown={navigate}
  onclick={closeFromBackdrop}
>
  <div class="flex min-h-0 [&_img]:rounded-lg [&_img]:bg-background {request.mediaKind === 'video' ? 'flex-1' : 'pt-[max(0rem,calc(var(--solus-titlebar-height)-0.75rem))]'}">
    {#if request.mediaKind === "video"}
      <div class="flex min-h-0 min-w-0 flex-1 items-center justify-center px-4 pt-[max(1rem,var(--solus-titlebar-height))] pb-4 [container-type:size]">
        <div data-viewer-part class="contents">
          {#if hostRequest}
            <HostVideoPlayer request={hostRequest} {label} class="max-w-[calc(100cqh*var(--video-ratio))]" />
          {:else}
            <VideoPlayer src={request.path} {label} class="max-w-[calc(100cqh*var(--video-ratio))]" />
          {/if}
        </div>
      </div>
    {:else if image.hasFailed}
      <div role="alert" data-viewer-part class="m-auto p-6 text-center text-workspace-chrome">
        <p>The host could not send this image.</p>
        <button type="button" class="mt-3 rounded-md px-3 py-2 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white" onclick={() => { void image.retry().catch(() => {}); }}>Try again</button>
      </div>
    {:else if shownSrc}
      <ImageFilePreview inModal src={shownSrc} title={label} dragSource={() => mediaDragSource(hostRequest, src, label)} />
    {:else}
      <p role="status" class="m-auto p-6 text-workspace-chrome text-white/70">Loading image…</p>
    {/if}
  </div>

  {#snippet imageActions()}
    {#if !image.hasFailed}
      <Button variant="ghost" size="lg" class="aria-disabled:opacity-50" aria-label={copied ? "Image copied" : "Copy image"} aria-disabled={!src} onclick={copy}>
        {#if copied}<Check />{:else}<Copy />{/if}
        <span class="min-w-[3.25rem] text-left {snapshot ? '@max-[52rem]:hidden' : '@max-[40rem]:hidden'}">{copied ? "Copied" : "Copy"}</span>
      </Button>
    {/if}
    {#if !snapshot && request.mediaKind === "image"}
      <PreviewImageAttachButton src={image.hasFailed ? null : src} name={label} {hostRequest} />
    {/if}
    {#if snapshot}
      {#if attachAction}
        <Button variant="ghost" size="lg" aria-label="Attach to chat" onclick={attachAction.onAction}>
          <Paperclip />
          <span class="@max-[52rem]:hidden">Attach to chat</span>
        </Button>
      {/if}
      {#if pageIsOpen}
        <Button variant="ghost" size="lg" aria-label="Annotate page" disabled={isOpeningPage} onclick={() => openPage(true)}>
          <PenLine />
          <span class="@max-[52rem]:hidden">Annotate</span>
        </Button>
      {/if}
      <Button variant="ghost" size="lg" aria-label="Open in pane" disabled={isOpeningPage} onclick={() => openPage(false)}>
        <PanelRight />
        <span class="@max-[52rem]:hidden">Open in pane</span>
      </Button>
    {/if}
  {/snippet}
  <MediaViewerBar
    {label}
    detail={snapshot ? snapshotAddress(snapshot) : undefined}
    position={{ index: gallery.index, count: gallery.paths.length }}
    hasPrevious={gallery.hasPrevious}
    hasNext={gallery.hasNext}
    onNavigate={(direction) => direction < 0 ? gallery.previous() : gallery.next()}
    closeLabel="Close media preview"
    onClose={() => dialog.close()}
    children={request.mediaKind === "video" ? undefined : imageActions}
  />
</dialog>
