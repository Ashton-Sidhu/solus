<script lang="ts">
  import { fileDrag } from "../../lib/file-drag";
  import PreviewImageAttachButton from "../files/PreviewImageAttachButton.svelte";
  import { tick } from "svelte";
  import {
    getMarkdownImageContext,
    isMarkdownVideo,
    knownImageWidth,
    markdownAssetId,
    markdownImageFileName,
    markdownImagePath,
    zoomScrollOffset,
  } from "./lib/markdown-image";
  import { getReplyFrameMessage, replyImageSizeOf } from "./lib/reply-frame-layout";
  import { dataUrlPixelSize } from "@solus/contracts/image-size";
  import { ImageOff as ImageOffIcon } from "@lucide/svelte";
  import { HostVideoPlayer, VideoPlayer } from "../ui/video-player";
  import { HostMediaUrl, type HostMediaRequest } from "../../lib/host-media-url.svelte";

  interface Props {
    href?: string;
    hostPath?: string;
    title?: string;
    text?: string;
    expandable?: boolean;
  }

  let { href = "", hostPath, title = undefined, text = "", expandable = false }: Props = $props();
  let dialog = $state<HTMLDialogElement>();
  let expanded = $state(false);
  let zoomed = $state(false);
  let canZoom = $state(false);

  function measureFit(event: Event) {
    const picture = event.currentTarget as HTMLImageElement;
    canZoom =
      picture.naturalWidth > picture.clientWidth + 1 ||
      picture.naturalHeight > picture.clientHeight + 1;
  }

  function expand() {
    expanded = true;
    dialog?.showModal();
  }

  async function toggleZoom(event: MouseEvent) {
    if (!canZoom) return;
    if (zoomed) {
      zoomed = false;
      return;
    }
    const fitted = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const fromPointer = event.detail > 0;
    const fractionX = fromPointer ? (event.clientX - fitted.left) / fitted.width : 0.5;
    const fractionY = fromPointer ? (event.clientY - fitted.top) / fitted.height : 0.5;
    zoomed = true;
    await tick();
    if (!dialog) return;
    const viewer = dialog.getBoundingClientRect();
    const pointerX = fromPointer ? event.clientX - viewer.left : viewer.width / 2;
    const pointerY = fromPointer ? event.clientY - viewer.top : viewer.height / 2;
    dialog.scrollLeft = zoomScrollOffset(fractionX, dialog.scrollWidth, pointerX);
    dialog.scrollTop = zoomScrollOffset(fractionY, dialog.scrollHeight, pointerY);
  }

  function closeOnBackdrop(event: MouseEvent) {
    if (!dialog) return;
    const viewer = dialog.getBoundingClientRect();
    const inside =
      event.clientX >= viewer.left &&
      event.clientX <= viewer.right &&
      event.clientY >= viewer.top &&
      event.clientY <= viewer.bottom;
    if (!inside) dialog.close();
  }
  const context = getMarkdownImageContext();
  const assetId = $derived(markdownAssetId(href));
  const path = $derived(hostPath ?? markdownImagePath(href, context?.cwd()));
  const isVideo = $derived(isMarkdownVideo(href, path, assetId));
  const replyMessage = getReplyFrameMessage();
  const knownSize = $derived(
    path
      ? replyImageSizeOf(replyMessage?.(), path, context?.cwd())
      : /^\s*data:image\//i.test(href)
        ? (dataUrlPixelSize(href.trim()) ?? undefined)
        : undefined,
  );
  const hostRequest = $derived.by((): HostMediaRequest | null => {
    const serverId = context?.serverId();
    if (!serverId || (!path && !assetId)) return null;
    return {
      serverId,
      path: path ?? undefined,
      assetId: assetId ?? undefined,
      ctx: context?.ctx(),
    };
  });
  const image = new HostMediaUrl(() => (isVideo ? null : hostRequest));
  const src = $derived(hostPath ? image.url : !hostRequest || image.hasFailed ? href : image.url);
  let brokenSrc = $state<string | null>(null);
  const isMissing = $derived((!!hostPath && image.hasFailed) || (src !== null && src === brokenSrc));
  const fileName = $derived(markdownImageFileName(href, path, assetId));

  function dragSource() {
    if (hostRequest) {
      const { serverId, ctx } = hostRequest;
      if (assetId) return { serverId, ctx, assetId };
      if (path) return { serverId, ctx, path };
    }
    return src && /^(?:data:image\/|blob:|https?:\/\/)/i.test(src)
      ? { imageUrl: src, name: /^(?:data:|blob:)/i.test(src) ? undefined : fileName ?? undefined }
      : null;
  }
</script>

{#if isVideo}
  {#key href}
    {#if hostRequest}
      <HostVideoPlayer request={hostRequest} label={text || title || ""} class="my-2 max-w-[40rem]" />
    {:else}
      <VideoPlayer src={href} label={text || title || ""} class="my-2 max-w-[40rem]" />
    {/if}
  {/key}
{:else if isMissing}
  <span
    role="img"
    aria-label={text ? `Image not found: ${text}` : "Image not found"}
    title={path ?? href}
    class="@container flex h-28 max-h-full w-full max-w-[22rem] flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border border-border/50 bg-muted/30 px-4 text-muted-foreground"
  >
    <ImageOffIcon class="mb-0.5 size-5 shrink-0 opacity-50" aria-hidden="true" />
    <span class="text-sm @max-[10rem]:hidden">Image not found</span>
    {#if text || fileName}
      <span class="max-w-full truncate text-xs opacity-60 @max-[10rem]:hidden">{text || fileName}</span>
    {/if}
  </span>
{:else if !src && knownSize}
  <span
    role="img"
    aria-label={text || "Image"}
    aria-busy="true"
    style:width={knownImageWidth(knownSize, expandable ? 30 : undefined)}
    style:aspect-ratio={`${knownSize.width} / ${knownSize.height}`}
    class={expandable ? "block max-h-[30rem] max-w-[min(100%,30rem)] rounded-lg border border-border/40" : "block max-w-full"}
  ></span>
{:else if src && expandable}
  <button
    type="button"
    class="block max-w-full cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    aria-label={text ? `Expand image: ${text}` : "Expand image"}
    onclick={expand}
  >
    <img
      use:fileDrag={dragSource}
      {src}
      {title}
      alt={text}
      loading="lazy"
      onerror={() => (brokenSrc = src)}
      style:width={knownSize ? knownImageWidth(knownSize, 30) : undefined}
      style:aspect-ratio={knownSize ? `${knownSize.width} / ${knownSize.height}` : undefined}
      class="block h-auto max-h-[30rem] max-w-[min(100%,30rem)] rounded-lg border border-border/40"
    />
  </button>
  <dialog
    bind:this={dialog}
    class="scrollbar-on-hover m-auto max-h-[90dvh] max-w-[90vw] overflow-auto rounded-lg bg-transparent p-0 outline-none backdrop:media-backdrop"
    aria-label={text || "Image"}
    onclick={closeOnBackdrop}
    onclose={() => {
      expanded = false;
      zoomed = false;
      canZoom = false;
    }}
  >
    {#if expanded}
      <div class="sticky top-0 z-10 flex h-0 justify-end pe-2">
        <div class="mt-2 h-fit rounded-md bg-background">
          <PreviewImageAttachButton {src} name={fileName ?? "Media"} {hostRequest} />
        </div>
      </div>
      <button
        type="button"
        class="block outline-none {zoomed
          ? 'cursor-zoom-out'
          : canZoom
            ? 'cursor-zoom-in'
            : 'cursor-default'}"
        aria-label={zoomed ? "Fit image to the window" : "Zoom image to actual size"}
        aria-pressed={zoomed}
        onclick={toggleZoom}
      >
        <img
          use:fileDrag={dragSource}
          {src}
          alt={text}
          onload={measureFit}
          class="block {zoomed
            ? 'max-h-none max-w-none'
            : 'max-h-[90dvh] max-w-[90vw] object-contain'}"
        />
      </button>
    {/if}
  </dialog>
{:else if src}
  <img
    use:fileDrag={dragSource}
    {src}
    {title}
    alt={text}
    loading="lazy"
    onerror={() => (brokenSrc = src)}
    style:width={knownSize ? knownImageWidth(knownSize) : undefined}
    style:aspect-ratio={knownSize ? `${knownSize.width} / ${knownSize.height}` : undefined}
    class="block h-auto max-w-full"
  />
{/if}
