<script lang="ts">
  import type { PptxRenderer } from "pptx-browser";
  import type { PresentationSlide } from "./lib/document-preview";

  let { slide, renderer, thumbnail = false }: {
    slide: PresentationSlide;
    renderer?: PptxRenderer;
    thumbnail?: boolean;
  } = $props();
  let failed = $state(false);
  const ratio = $derived(renderer ? renderer.slideSize.cx / renderer.slideSize.cy : 16 / 9);

  function paint(canvas: HTMLCanvasElement) {
    const deck = renderer;
    if (!deck) return;
    const index = slide.index - 1;
    const width = Math.round(Math.min(thumbnail ? 640 : 1920, (thumbnail ? 640 : 1920) * ratio));
    let disposed = false;
    const draw = () => {
      void deck.renderSlide(index, canvas, width).catch(() => { if (!disposed) failed = true; });
    };
    if (!thumbnail) { draw(); return () => { disposed = true; }; }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      draw();
    });
    observer.observe(canvas);
    return () => { disposed = true; observer.disconnect(); };
  }
</script>

{#if slide.canvas && renderer && !failed}
  <canvas {@attach paint} role="img" aria-label={slide.lines.join(" ") || `Slide ${slide.index}`}
    class="block size-full" style:aspect-ratio={ratio}></canvas>
{:else}
  <div class="@container/slide flex size-full flex-col justify-center overflow-hidden bg-background px-[7%] text-left text-foreground" style:aspect-ratio={ratio}>
    {#each slide.lines as line, index (index)}
      <p class={index === 0 ? "text-[5cqw] leading-tight font-semibold" : "mt-[2%] text-[3cqw] leading-snug"}>{line}</p>
    {/each}
    {#if failed && !thumbnail}<p class="mt-2 text-xs">Slide graphics could not be displayed.</p>{/if}
  </div>
{/if}
