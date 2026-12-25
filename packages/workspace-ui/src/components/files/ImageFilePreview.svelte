<script lang="ts">
  import { fileDrag } from "../../lib/file-drag";
  import { imagePinch, resizeImage } from "./lib/image-pinch";

  let { src, title, dragSource, inModal = false }: {
    src: string;
    title: string;
    dragSource?: Parameters<typeof fileDrag>[1];
    inModal?: boolean;
  } = $props();
  // Keyed by src so a new image starts unzoomed while the same <img> keeps showing the old one until it decodes.
  let failedSrc = $state<string | null>(null);
  const failed = $derived(failedSrc === src);
  let zoomedTo = $state<{ src: string; width: number } | null>(null);
  const width = $derived(zoomedTo?.src === src ? zoomedTo.width : null);
  const zoomed = $derived(width !== null);
  let canZoom = $state(false);
  let viewport = $state<HTMLDivElement>();
  let picture = $state<HTMLImageElement>();

  function measureFit() {
    if (!picture || zoomed) return;
    canZoom =
      picture.naturalWidth > picture.clientWidth + 1 ||
      picture.naturalHeight > picture.clientHeight + 1;
  }

  function zoom(factor: number | null, x?: number, y?: number) {
    if (picture && viewport) void resizeImage(picture, viewport, (value) => (zoomedTo = value === null ? null : { src, width: value }), factor, x, y);
  }

  function toggleZoom(event: MouseEvent) {
    measureFit();
    if (zoomed) zoomedTo = null;
    else if (canZoom) zoom(null, event.detail ? event.clientX : undefined, event.detail ? event.clientY : undefined);
  }
</script>

<div bind:this={viewport} class="flex min-h-0 min-w-0 flex-1 overflow-auto {inModal ? '@container p-3' : '[container-type:size] p-4'}" data-testid="image-file-preview">
  {#if failed}
    <p role="alert" class="m-auto text-workspace-chrome text-(--solus-status-error)">
      This image could not be displayed. The file may be damaged or use an unsupported format.
    </p>
  {:else}
    <button
      type="button"
      class="mx-auto flex shrink-0 items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-ring {zoomed
        ? 'cursor-zoom-out'
        : canZoom
          ? 'cursor-zoom-in'
          : 'cursor-default'}"
      class:my-auto={!inModal || zoomed}
      aria-label={zoomed ? "Fit image to the window" : "Zoom image to actual size"}
      aria-pressed={zoomed}
      onclick={toggleZoom}
    >
      <img
        bind:this={picture}
        use:imagePinch={zoom}
        style:width={width === null ? undefined : width + "px"}
        use:fileDrag={(target) => dragSource?.(target) ?? null}
        {src}
        alt={title}
        class={zoomed ? "max-h-none max-w-none" : [
          "max-w-[100cqw] object-contain",
          inModal ? "max-h-full" : "max-h-[100cqh]",
        ]}
        onload={measureFit}
        onerror={() => (failedSrc = src)}
      />
    </button>
  {/if}
</div>
