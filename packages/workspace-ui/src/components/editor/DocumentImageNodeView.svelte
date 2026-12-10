<script lang="ts">
  import { isAllowedUri } from "@tiptap/extension-link";
  import { untrack } from "svelte";
  import { Maximize2 as ExpandIcon } from "@lucide/svelte";
  import type { FilePreviewRequest } from "../../lib/filePreview";
  import { mediaName } from "../media/lib/media-request";
  import { MediaSource, type MediaKind } from "../media/lib/media-source.svelte";
  import VideoTile from "../media/VideoTile.svelte";
  import { isColumnShare, type DocumentImageAttributes } from "./lib/document-image-view";

  interface Props {
    attributes: DocumentImageAttributes;
    location: () => FilePreviewRequest["source"];
    isEditable: () => boolean;
    onView: (image: DocumentImageAttributes, kind: MediaKind) => void;
  }

  let { attributes, location, isEditable, onView }: Props = $props();

  let current = $state.raw(untrack(() => attributes));
  let fitsButton = $state(false);
  const linkHref = $derived(current.linkHref && isAllowedUri(current.linkHref) ? current.linkHref : undefined);
  const source = new MediaSource(() => ({ href: current.src, location: location() }));

  export function setAttributes(next: DocumentImageAttributes): void {
    current = next;
  }

  function view() {
    if (source.url && !source.isMissing) onView(current, source.kind);
  }
</script>

{#if source.kind === "video" && source.url && !source.isMissing}
  <VideoTile
    url={source.url}
    href={current.src}
    label={current.alt || current.title || mediaName(current.src, "video")}
    onOpen={view}
    onLoadError={() => source.loadFailed()}
  />
{:else}
  <svelte:element this={linkHref ? "a" : "span"} href={linkHref} tabindex={linkHref ? -1 : undefined} class="block">
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <img
      src={source.url ?? undefined}
      alt={current.alt}
      title={current.title}
      width={isColumnShare(current.width) ? "100%" : current.width}
      height={current.height}
      onload={(event) => {
        const { clientWidth, clientHeight } = event.currentTarget as HTMLImageElement;
        fitsButton = clientWidth >= 72 && clientHeight >= 48;
      }}
      onerror={() => source.loadFailed()}
      ondblclick={view}
      onclick={() => {
        if (!isEditable() && !linkHref) view();
      }}
    />
  </svelte:element>
  {#if fitsButton && !source.isMissing}
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={current.alt ? `Expand image: ${current.alt}` : "Expand image"}
      title="Expand image"
      class="absolute top-2 right-2 flex size-7 cursor-pointer items-center justify-center rounded-md bg-black/60 text-white opacity-0 transition-opacity duration-(--duration-quick) group-hover/doc-image:opacity-100 hover:bg-black/80 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none pointer-coarse:tap-area pointer-coarse:opacity-100 in-[.ProseMirror-selectednode]:opacity-100"
      onmousedown={(event) => event.preventDefault()}
      onclick={view}
    >
      <ExpandIcon size={14} aria-hidden="true" />
    </button>
  {/if}
{/if}
