<script lang="ts">
  import { Play } from "@lucide/svelte";
  import { onMount, tick } from "svelte";
  import type { PptxRenderer } from "pptx-browser";
  import type { PresentationSlide } from "./lib/document-preview";
  import { Button } from "../ui/button";
  import SlideSurface from "./SlideSurface.svelte";
  import SlideShow from "./SlideShow.svelte";
  import { getFilePreviewToolbar } from "./lib/file-preview-toolbar";

  let { slides, renderer, title }: { slides: PresentationSlide[]; renderer?: PptxRenderer; title: string } = $props();
  const registerToolbar = getFilePreviewToolbar();
  let index = $state(0);
  let grid: HTMLElement;
  let show: SlideShow;
  const ratio = $derived(renderer ? renderer.slideSize.cx / renderer.slideSize.cy : 16 / 9);

  function card(at: number) {
    return grid?.querySelector<HTMLButtonElement>(`[data-slide-index="${at}"]`);
  }

  function present(at: number) {
    index = at;
    show.start(true);
  }

  async function restoreSelection() {
    await tick();
    card(index)?.focus({ preventScroll: true });
    card(index)?.scrollIntoView({ block: "nearest" });
  }

  function gridKey(event: KeyboardEvent) {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === "F5") {
      event.preventDefault();
      present(event.shiftKey ? index : 0);
      return;
    }
    if (event.shiftKey || !(event.target instanceof Element) || !event.target.closest("[data-slide-index]")) return;
    let next = index;
    switch (event.key) {
      case "ArrowLeft": next--; break;
      case "ArrowRight": next++; break;
      case "ArrowDown": case "ArrowUp": {
        const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
        next += event.key === "ArrowDown" ? columns : -columns;
        break;
      }
      case "Home": next = 0; break;
      case "End": next = slides.length - 1; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    card(Math.max(0, Math.min(next, slides.length - 1)))?.focus();
  }

  onMount(() => {
    if (!slides.length) return;
    if (/\.pps[mx]$/i.test(title)) show.start(false);
    else if (grid.closest("dialog[open]")) card(0)?.focus({ preventScroll: true });
    return registerToolbar(slideActions);
  });
</script>

{#snippet slideActions()}
  <span class="hidden shrink-0 text-xs tabular-nums text-muted-foreground @[38rem]/file-toolbar:inline">{slides.length} {slides.length === 1 ? "slide" : "slides"}</span>
  <Button variant="ghost" size="icon" class="no-drag" aria-label="Play slideshow from start" title="Play slideshow from start" onclick={() => present(0)}>
    <Play aria-hidden="true" fill="currentColor" />
  </Button>
{/snippet}

{#if slides.length}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="@container flex min-h-0 flex-1 flex-col bg-background text-foreground" onkeydown={gridKey}>
    <div class="min-h-0 flex-1 overflow-auto bg-background p-4 @lg:p-6">
      <nav bind:this={grid} aria-label="Choose a slide to present"
        class="grid grid-cols-1 gap-x-5 gap-y-6 @md:grid-cols-2 @5xl:grid-cols-3">
        {#each slides as slide, i (slide.index)}
          {@const caption = slide.title || slide.lines[0]}
          <div class="min-w-0">
            <button type="button" data-slide-index={i} tabindex={i === index ? 0 : -1}
              aria-label={`Present slide ${i + 1}${caption ? ", " + caption : ""}`}
              aria-current={i === index ? "page" : undefined} onfocus={() => index = i} onclick={() => present(i)}
              class="group flex w-full min-w-0 flex-col gap-2.5 text-left outline-none">
              <span class="relative flex w-full items-center justify-center overflow-hidden rounded-md border border-border bg-background shadow-sm group-hover:ring-2 group-hover:ring-ring group-focus-visible:ring-2 group-focus-visible:ring-ring" style:aspect-ratio={ratio} aria-hidden="true">
                <SlideSurface {renderer} {slide} thumbnail />
                <span class="pointer-events-none absolute inset-0 hidden items-center justify-center bg-black/15 group-hover:flex"><span class="rounded-full bg-black/70 p-2.5 text-white"><Play class="size-5" fill="currentColor" /></span></span>
              </span>
              <span class="flex w-full items-baseline gap-2 text-sm">
                <span class="font-mono text-xs tabular-nums text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
                <span class="truncate font-medium">{caption || `Slide ${i + 1}`}</span>
              </span>
            </button>
            {#if slide.notes}
              <div role="note" aria-label={`Speaker notes for slide ${i + 1}`} class="mt-2 border-l-2 border-border pl-3">
                <p class="text-xs font-medium text-muted-foreground">Speaker notes</p>
                <p class="mt-1 whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere text-foreground">{slide.notes}</p>
              </div>
            {/if}
          </div>
        {/each}
      </nav>
    </div>
  </div>
  <SlideShow bind:this={show} bind:index {title} {renderer} {slides} onfinish={restoreSelection} />
{:else}
  <p class="m-auto p-6 text-workspace-chrome text-muted-foreground">This presentation has no slides.</p>
{/if}
