<script lang="ts">
  import ImageOffIcon from "@lucide/svelte/icons/image-off";
  import { dataUrlPixelSize } from "@solus/contracts/image-size";
  import { fileDrag } from "../../lib/file-drag";
  import type { FilePreviewRequest } from "../../lib/filePreview";
  import { getMarkdownImageContext, knownImageWidth, markdownAssetId, markdownImageFileName, markdownImagePath } from "../conversation/lib/markdown-image";
  import { getReplyFrameMessage, replyImageSizeOf } from "../conversation/lib/reply-frame-layout";
  import MediaFileModal from "../files/MediaFileModal.svelte";
  import { VideoPlayer } from "../ui/video-player";
  import { getMediaGallery } from "./lib/media-gallery";
  import { hostPathHref, mediaDragSource, mediaLocation, mediaName, mediaPreview } from "./lib/media-request";
  import { MediaSource, type MediaKind } from "./lib/media-source.svelte";
  import VideoTile from "./VideoTile.svelte";

  interface Props {
    href?: string;
    hostPath?: string;
    title?: string;
    text?: string;
    kind?: MediaKind;
    variant?: "plain" | "reply" | "document";
    opensViewer?: boolean;
    attributes?: Record<string, string | number | boolean>;
  }

  let {
    href = "",
    hostPath,
    title = undefined,
    text = "",
    kind,
    variant = "plain",
    opensViewer = variant !== "plain",
    attributes = {},
  }: Props = $props();

  const context = getMarkdownImageContext();
  const gallery = getMediaGallery();
  const replyMessage = getReplyFrameMessage();
  const location = $derived(mediaLocation(context));
  const source = new MediaSource(() => ({ href, hostPath, kind, location }));
  const path = $derived(hostPath ?? markdownImagePath(href, location.cwd));
  const fileName = $derived(markdownImageFileName(href, path, markdownAssetId(href)));
  const maxHeightRem = $derived(variant === "reply" ? 30 : undefined);
  const knownSize = $derived.by(() => {
    if (attributes.width || attributes.height) return undefined;
    if (path) return replyImageSizeOf(replyMessage?.(), path, location.cwd);
    return /^\s*data:image\//i.test(href) ? (dataUrlPixelSize(href.trim()) ?? undefined) : undefined;
  });
  const playsInline = $derived(variant !== "document" && !source.isOtherKind);
  const isMissing = $derived(
    source.isMissing || (source.kind === "video" && !playsInline && source.hostRefused && !source.url),
  );
  const name = $derived(text || title || mediaName(path ?? href, source.kind));
  let viewing = $state.raw<FilePreviewRequest | null>(null);

  function view(shownUrl?: string) {
    viewing = mediaPreview({
      href: shownUrl ?? (hostPath ? hostPathHref(hostPath) : href),
      name,
      kind: source.kind,
      images: shownUrl ? [] : gallery?.(),
      location,
    });
  }

  function viewImage(event: Event & { currentTarget: HTMLImageElement }) {
    event.preventDefault();
    const { currentSrc, src } = event.currentTarget;
    view(currentSrc && currentSrc !== src ? currentSrc : undefined);
  }
</script>

{#if isMissing}
  {@const kindLabel = source.kind === "video" ? "Video" : "Image"}
  <span
    role="img"
    aria-label={text ? `${kindLabel} not found: ${text}` : `${kindLabel} not found`}
    title={path ?? href}
    class="@container flex h-28 max-h-full w-full max-w-[22rem] flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border border-border/50 bg-muted/30 px-4 text-muted-foreground"
  >
    <ImageOffIcon class="mb-0.5 size-5 shrink-0 opacity-50" aria-hidden="true" />
    <span class="text-sm @max-[10rem]:hidden">{kindLabel} not found</span>
    {#if text || fileName}
      <span class="max-w-full truncate text-xs opacity-60 @max-[10rem]:hidden">{text || fileName}</span>
    {/if}
  </span>
{:else if source.kind === "video" && playsInline}
  {#key href}
    <VideoPlayer
      src={source.url}
      label={text || title || ""}
      sourceFailed={source.hostRefused}
      onRetry={source.request ? () => source.retry() : undefined}
      class="my-2 max-w-[40rem]"
    />
  {/key}
{:else if source.kind === "video"}
  {#if source.url}
    <VideoTile url={source.url} {href} label={name} onOpen={() => view()} onLoadError={() => source.loadFailed()} />
  {/if}
{:else if !source.url && knownSize}
  <span
    role="img"
    aria-label={text || "Image"}
    aria-busy="true"
    style:width={knownImageWidth(knownSize, maxHeightRem)}
    style:aspect-ratio={`${knownSize.width} / ${knownSize.height}`}
    class={variant === "reply" ? "block max-h-[30rem] max-w-[min(100%,30rem)] rounded-lg border border-border/40" : "block max-w-full"}
  ></span>
{:else if source.url || variant === "document"}
  {@const canView = opensViewer && !!source.url}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <img
    {...attributes}
    use:fileDrag={() => mediaDragSource(source.request, source.url, fileName)}
    src={source.url ?? undefined}
    {title}
    alt={text}
    loading={variant === "document" ? undefined : "lazy"}
    role={canView ? "button" : undefined}
    tabindex={canView ? 0 : undefined}
    aria-haspopup={canView ? "dialog" : undefined}
    aria-label={canView ? (text ? `Expand image: ${text}` : "Expand image") : undefined}
    style:width={knownSize ? knownImageWidth(knownSize, maxHeightRem) : undefined}
    style:aspect-ratio={knownSize ? `${knownSize.width} / ${knownSize.height}` : undefined}
    class={[
      variant === "reply" && "block h-auto max-h-[30rem] max-w-[min(100%,30rem)] rounded-lg border border-border/40",
      variant === "plain" && "block h-auto max-w-full",
      canView && "cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    ]}
    onerror={() => source.loadFailed()}
    onclick={canView ? viewImage : undefined}
    onkeydown={canView ? (event) => {
      if (event.key === "Enter" || event.key === " ") viewImage(event);
    } : undefined}
  />
{/if}
{#if viewing}
  <MediaFileModal request={viewing} onclose={() => (viewing = null)} />
{/if}
