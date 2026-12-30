<script lang="ts">
  import { ChevronLeft, ChevronRight, LayoutGrid, Maximize } from "@lucide/svelte";
  import { onDestroy } from "svelte";
  import type { PptxRenderer } from "pptx-browser";
  import { Button } from "../ui/button";
  import type { PresentationSlide } from "./lib/document-preview";
  import SlideSurface from "./SlideSurface.svelte";

  let { slides, renderer, title, index = $bindable(), onfinish }: {
    slides: PresentationSlide[]; renderer?: PptxRenderer; title: string; index: number; onfinish: () => void;
  } = $props();
  let dialog: HTMLDialogElement;
  let stage: HTMLDivElement;
  let playing = $state(false);
  let fullscreen = $state(false);
  let controls = $state(true);
  let hideTimer: ReturnType<typeof setTimeout>;
  let touchStart: number | undefined;
  let swiped = false;
  let blackedOut = $state(false);
  const ratio = $derived(renderer ? renderer.slideSize.cx / renderer.slideSize.cy : 16 / 9);

  const nearbySlides = $derived(playing ? slides.slice(Math.max(0, index - 1), index + 2) : []);

  function reveal() {
    controls = true;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => controls = false, 2200);
  }

  function enterFullscreen() {
    // Some embedded clients only permit the window-sized stage.
    void stage.requestFullscreen?.().catch(() => {});
  }

  export function start(useFullscreen: boolean) {
    if (dialog.open) return;
    blackedOut = false;
    playing = true;
    dialog.showModal();
    stage.focus({ preventScroll: true });
    reveal();
    if (useFullscreen) enterFullscreen();
  }

  function finish() {
    if (!dialog.open) return;
    playing = false;
    clearTimeout(hideTimer);
    if (stage.ownerDocument.fullscreenElement === stage) void stage.ownerDocument.exitFullscreen().catch(() => {});
    dialog.close();
    onfinish();
  }

  function fullscreenChanged() {
    const active = stage.ownerDocument.fullscreenElement === stage;
    if (fullscreen && !active) finish();
    fullscreen = active;
  }

  function advance() {
    if (blackedOut) blackedOut = false;
    else if (index + 1 < slides.length) index++;
    else finish();
  }

  function back() {
    blackedOut = false;
    if (index > 0) index--;
  }

  function keydown(event: KeyboardEvent) {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if ((event.key === " " || event.key === "Enter") && event.target instanceof Element && event.target.closest("button")) return;
    const key = event.key;
    if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(key)) advance();
    else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(key)) back();
    else switch (key) {
      case "Escape": case "g": finish(); break;
      case "Home": index = 0; blackedOut = false; break;
      case "End": index = slides.length - 1; blackedOut = false; break;
      case "b": case "B": case ".": blackedOut = !blackedOut; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  onDestroy(() => clearTimeout(hideTimer));
</script>

<dialog bind:this={dialog} aria-label={`Presenting ${title}`}
  oncancel={(event) => { event.preventDefault(); finish(); }}
  class="no-drag fixed inset-0 m-0 size-full max-h-none max-w-none overflow-hidden border-0 bg-black p-0 text-white backdrop:bg-black">
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div bind:this={stage} role="region" aria-label="Slide show" tabindex="-1" onkeydown={keydown} onpointermove={reveal}
    onfullscreenchange={fullscreenChanged}
    class="relative flex size-full items-center justify-center bg-black outline-none [container-type:size] {controls ? '' : 'cursor-none'}">
    {#if playing}
      <button type="button" tabindex="-1" aria-label="Advance slide" class="absolute inset-0 flex size-full touch-pan-y items-center justify-center outline-none [cursor:inherit]"
        onpointerdown={(event) => {
          swiped = false;
          touchStart = event.isPrimary && event.pointerType === "touch" ? event.clientX : undefined;
          if (touchStart !== undefined) reveal();
        }}
        onpointerup={(event) => {
          if (touchStart === undefined) return;
          const distance = event.clientX - touchStart;
          touchStart = undefined;
          if (Math.abs(distance) < 48) return;
          swiped = true;
          if (distance > 0) back(); else advance();
        }}
        onpointercancel={() => touchStart = undefined}
        onclick={() => { if (!swiped) advance(); swiped = false; }}>
        <span class="pointer-events-none relative block overflow-hidden {blackedOut ? 'invisible' : ''}" style:aspect-ratio={ratio} style:width={`min(100cqw, calc(100cqh * ${ratio}))`}>
          {#each nearbySlides as slide (slide.index)}
            <span class="absolute inset-0" hidden={slide !== slides[index]}>
              <SlideSurface {slide} {renderer} />
            </span>
          {/each}
        </span>
      </button>
      <span class="sr-only" aria-live="polite" aria-atomic="true">Slide {index + 1} of {slides.length}. {slides[index].lines.join(" ")}</span>
      <div role="toolbar" aria-label="Presentation controls" onpointerenter={reveal}
        class="absolute bottom-4 left-1/2 flex max-w-full -translate-x-1/2 cursor-auto items-center gap-1 rounded-full border border-white/20 bg-neutral-950/90 px-2 py-1 text-white shadow-lg focus-within:pointer-events-auto focus-within:opacity-100 hover:pointer-events-auto hover:opacity-100 {controls ? '' : 'pointer-events-none opacity-0'}">
        <Button variant="ghost" size="icon" class="hover:bg-white/15 hover:text-white" aria-label="Back to slide overview" title="Slide overview (Esc)" onclick={finish}><LayoutGrid /></Button>
        <span class="mx-1 h-4 w-px bg-white/25"></span>
        <Button variant="ghost" size="icon" class="hover:bg-white/15 hover:text-white" aria-label="Previous slide" title="Previous slide" disabled={index === 0} onclick={back}><ChevronLeft /></Button>
        <span class="whitespace-nowrap px-1 text-xs tabular-nums" aria-hidden="true">{index + 1} / {slides.length}</span>
        <Button variant="ghost" size="icon" class="hover:bg-white/15 hover:text-white" aria-label={index === slides.length - 1 ? "End show" : "Next slide"} title={index === slides.length - 1 ? "End show" : "Next slide"} onclick={advance}><ChevronRight /></Button>
        {#if !fullscreen && stage?.ownerDocument.fullscreenEnabled}
          <Button variant="ghost" size="icon" class="hover:bg-white/15 hover:text-white" aria-label="Enter full screen" title="Enter full screen" onclick={enterFullscreen}><Maximize /></Button>
        {/if}
      </div>
    {/if}
  </div>
</dialog>
