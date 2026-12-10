<script lang="ts">
  import { tick } from "svelte";
  import { fileDrag } from "../../lib/file-drag";
  import { zoomScrollOffset } from "../conversation/lib/markdown-image";

  let { src, title, dragSource }: { src: string; title: string; dragSource?: Parameters<typeof fileDrag>[1] } = $props();
  let failed = $state(false);
  let zoomed = $state(false);
  let canZoom = $state(false);
  let viewport = $state<HTMLDivElement>();
  let picture = $state<HTMLImageElement>();

  function measureFit() {
    if (!picture || zoomed) return;
    canZoom =
      picture.naturalWidth > picture.clientWidth + 1 ||
      picture.naturalHeight > picture.clientHeight + 1;
  }

  async function toggleZoom(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    measureFit();
    if (zoomed) {
      zoomed = false;
      return;
    }
    if (!canZoom || !picture) return;
    const fitted = picture.getBoundingClientRect();
    const fromPointer = event.detail > 0;
    const fractionX = fromPointer ? (event.clientX - fitted.left) / fitted.width : 0.5;
    const fractionY = fromPointer ? (event.clientY - fitted.top) / fitted.height : 0.5;
    zoomed = true;
    await tick();
    if (!viewport) return;
    const frame = viewport.getBoundingClientRect();
    const pointerX = fromPointer ? event.clientX - frame.left : frame.width / 2;
    const pointerY = fromPointer ? event.clientY - frame.top : frame.height / 2;
    viewport.scrollLeft = zoomScrollOffset(fractionX, viewport.scrollWidth, pointerX);
    viewport.scrollTop = zoomScrollOffset(fractionY, viewport.scrollHeight, pointerY);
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
