<script lang="ts">
  import { fileDrag } from "../../lib/file-drag";
  import { imagePinch, resizeImage } from "./lib/image-pinch";

  let { src, title, dragSource }: { src: string; title: string; dragSource?: Parameters<typeof fileDrag>[1] } = $props();
  let failed = $state(false);
  let width = $state<number | null>(null);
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
    if (picture && viewport) void resizeImage(picture, viewport, (value) => (width = value), factor, x, y);
  }

  function toggleZoom(event: MouseEvent) {
    measureFit();
    if (zoomed) width = null;
    else if (canZoom) zoom(null, event.detail ? event.clientX : undefined, event.detail ? event.clientY : undefined);
  }
</script>

<div bind:this={viewport} class="flex min-h-0 min-w-0 flex-1 overflow-auto p-4 [container-type:size]" data-testid="image-file-preview">
  {#if failed}
    <p role="alert" class="m-auto text-workspace-chrome text-(--solus-status-error)">
      This image could not be displayed. The file may be damaged or use an unsupported format.
    </p>
  {:else}
    <button
      type="button"
      class="m-auto flex shrink-0 items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-ring {zoomed
        ? 'cursor-zoom-out'
        : canZoom
          ? 'cursor-zoom-in'
          : 'cursor-default'}"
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
        class={zoomed ? "max-h-none max-w-none" : "max-h-[100cqh] max-w-[100cqw] object-contain"}
        onload={measureFit}
        onerror={() => (failed = true)}
      />
    </button>
  {/if}
</div>
