<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import type {
    BrowserPage,
    BrowserViewport,
    BrowserViewportRequest,
  } from "@solus/contracts/browser-types";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { browserStore } from "../../contexts/browser/browser.store.svelte";
  import { Button } from "../ui/button";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import StreamedSurface from "./StreamedSurface.svelte";
  import { addressParts } from "./lib/address";
  import {
    nativeSurfaces,
    type NativeSurfacePresentation,
    type NativeSurfaceRect,
  } from "./lib/native-surface-coordinator.svelte";
  import { browserOverlays } from "./lib/browser-overlays.svelte";
  import {
    shouldUseNativeBrowser,
    supportsNativeBrowser,
  } from "./lib/browser-guest";
  import { stageDrag } from "./lib/stage-drag.svelte";
  import {
    FillViewport,
    fitStage,
    resizeViewport,
    type StageSize,
    type StageResizeEdge,
  } from "./lib/stage-math";


  interface Props {
    pageKey: string;
    serverId: string;
    page: BrowserPage;
    annotation?: Snippet<[number]>;
    annotationBlocksSurface?: boolean;
    captureCount?: number;
    statedViewport: BrowserViewport;
    active: boolean;
    maximized?: boolean;
    watchOnly?: boolean;
    onViewport: (request: BrowserViewportRequest) => void;
    onScale: (scale: number) => void;
    onSize: (size: StageSize) => void;
    onReload: () => void;
  }

  let {
    pageKey,
    serverId,
    page,
    annotation,
    annotationBlocksSurface = false,
    captureCount = 0,
    statedViewport,
    active,
    maximized = false,
    watchOnly = false,
    onViewport,
    onScale,
    onSize,
    onReload,
  }: Props = $props();

  const flashKey = $derived(captureCount);

  let host = $state<HTMLDivElement | null>(null);
  let availableWidth = $state(0);
  let availableHeight = $state(0);

  const fit = $derived(
    fitStage(page.viewport, availableWidth, availableHeight),
  );

  $effect(() => onScale(fit.scale));
  const nothingRenders = $derived(page.hostKind === "none");
  const canRenderHere = supportsNativeBrowser();
  const usesNativeSurface = $derived(
    shouldUseNativeBrowser(
      canRenderHere,
      serverId,
      serverConnections.localServerId(),
      page,
      browserStore.devicePersonKey,
    ),
  );

  let presentation: NativeSurfacePresentation | null = null;

  function publishSlot() {
    const box = host?.getBoundingClientRect();
    if (!box || box.width < 1 || box.height < 1) {
      presentation?.park();
      return;
    }
    const rect: NativeSurfaceRect = {
      left: Math.round(box.left),
      top: Math.round(box.top),
      width: Math.round(box.width),
      height: Math.round(box.height),
      layer: maximized ? "maximized" : "workspace",
    };
    if (presentation?.present(rect) === false) {
      presentation = nativeSurfaces.claimPresentation(pageKey);
      presentation.present(rect);
    }
  }

  $effect(() => {
    const node = host;
    if (!node || !active || !usesNativeSurface) {
      presentation?.release();
      presentation = null;
      return;
    }
    presentation = nativeSurfaces.claimPresentation(pageKey);
    publishSlot();

    const observer = new ResizeObserver(publishSlot);
    observer.observe(node);
    window.addEventListener("resize", publishSlot);
    window.addEventListener("scroll", publishSlot, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", publishSlot);
      window.removeEventListener("scroll", publishSlot, true);
      presentation?.release();
      presentation = null;
    };
  });

  $effect(() => {
    void fit.paintedWidth;
    void fit.paintedHeight;
    if (active && usesNativeSurface) publishSlot();
  });

  $effect(() => {
    const size = { width: availableWidth, height: availableHeight };
    untrack(() => onSize(size));
  });

  const fillViewport = new FillViewport();
  $effect(() => {
    if (watchOnly) return;
    const request = fillViewport.update(
      pageKey, active, page.viewport, availableWidth, availableHeight,
    );
    if (request) untrack(() => onViewport(request));
  });

  function startResize(edge: StageResizeEdge, event: PointerEvent) {
    if (page.viewport.mode === "fill") return;
    event.preventDefault();
    const origin = { x: event.clientX, y: event.clientY };
    const start = { width: page.viewport.width, height: page.viewport.height };
    const scale = fit.scale;
    const hasTouch = page.viewport.hasTouch;
    stageDrag.active = true;

    const move = (moveEvent: PointerEvent) => {
      const size = resizeViewport(
        start,
        { x: moveEvent.clientX - origin.x, y: moveEvent.clientY - origin.y },
        scale,
        edge,
      );
      onViewport({ mode: "custom", ...size, hasTouch });
    };
    const stop = () => {
      stageDrag.active = false;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  function nudge(edge: StageResizeEdge, event: KeyboardEvent) {
    const step = event.shiftKey ? 50 : 10;
    const delta = { x: 0, y: 0 };
    if (event.key === "ArrowRight") delta.x = step;
    else if (event.key === "ArrowLeft") delta.x = -step;
    else if (event.key === "ArrowDown") delta.y = step;
    else if (event.key === "ArrowUp") delta.y = -step;
    else return;
    event.preventDefault();
    const size = resizeViewport(
      { width: statedViewport.width, height: statedViewport.height },
      { x: delta.x / 2, y: delta.y / 2 },
      1,
      edge,
    );
    onViewport({ mode: "custom", ...size, hasTouch: statedViewport.hasTouch });
  }

  $effect(() => {
    const pill = annotation;
    if (!pill || !usesNativeSurface) return;
    browserOverlays.set(pageKey, pill, annotationBlocksSurface);
    return () => browserOverlays.clear(pageKey, pill);
  });

  const resizable = $derived(
    !watchOnly && page.viewport.mode !== "fill" && fit.scale > 0 && !nothingRenders,
  );

  const problemCode = $derived(
    page.problem?.kind === "target-unreachable"
      ? "ERR_CONNECTION_REFUSED"
      : page.problem?.kind === "surface-crashed"
        ? "ERR_RENDERER_GONE"
        : "ERR_LOAD_FAILED",
  );
  const problemHeadline = $derived(
    page.problem?.kind === "target-unreachable"
      ? `${addressParts(page.url).host} isn't responding`
      : page.problem?.kind === "surface-crashed"
        ? "This browser page stopped responding"
        : "This page failed to load",
  );
  const branchLabel = $derived(
    page.target.kind === "url" ? (page.target.branch ?? "") : "",
  );
</script>

<div
  class="text-workspace-chrome browser-canvas @container/stage relative flex min-h-0 flex-1 flex-col overflow-hidden bg-(--solus-container-bg) shadow-[inset_0_1px_0_var(--hairline)]"
>
  <div
    class="relative flex min-h-0 flex-1 items-center justify-center {page
      .viewport.mode !== 'fill'
      ? 'p-[1.625rem]'
      : ''}"
    bind:clientWidth={availableWidth}
    bind:clientHeight={availableHeight}
  >
    <div
      bind:this={host}
      class="relative rounded-xl bg-[var(--card)] shadow-[shadow:0_0_0_0.5px_var(--hairline-strongest),0_0.125rem_0.25rem_-0.125rem_rgba(0,0,0,0.16),0_1.625rem_3.75rem_-1.625rem_rgba(0,0,0,0.45)]"
      style:width="{fit.paintedWidth}px"
      style:height="{fit.paintedHeight}px"
    >
    {#if page.devToolsOpen && !usesNativeSurface}
      <div
        class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 rounded-xl bg-(--solus-container-bg)/95 px-6 text-center"
      >
        <p class="text-(--solus-text-primary)">
          DevTools are open on this page.
        </p>
        <p class="text-(--solus-text-tertiary)">
          Chromium allows one inspector at a time, so Solus cannot stream or
          drive the page until the DevTools window is closed.
        </p>
      </div>
    {/if}

    {#if !usesNativeSurface}
      <StreamedSurface {pageKey} {page} {active} {watchOnly} />
    {/if}

    {#if usesNativeSurface && page.problem?.kind === "no-surface"}
      <div
        class="flex h-full w-full flex-col items-center justify-center gap-2 rounded-xl px-6 text-center"
      >
        <p class="text-(--solus-text-secondary)">
          Nothing here is rendering this page yet.
        </p>
        <p class="text-(--solus-text-tertiary)">
          {page.problem.message}
        </p>
      </div>
    {:else if page.problem && page.problem.kind !== "no-surface"}
      <div
        class="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-[var(--card)] p-8"
      >
        <div class="flex w-full min-w-0 max-w-[26rem] flex-col items-start gap-3">
          <span
            class="rounded-full bg-[color-mix(in_oklch,var(--failure)_14%,transparent)] px-2 py-0.5 font-medium text-[color:color-mix(in_oklch,var(--failure)_72%,var(--foreground))]"
          >
            {problemCode}
          </span>
          <div class="w-full min-w-0">
            <p
              class="font-semibold text-[length:calc(var(--text-workspace-chrome)+0.25rem)] text-(--solus-text-primary)"
            >
              {problemHeadline}
            </p>
            <p
              class="mt-1.5 leading-relaxed wrap-anywhere text-(--solus-text-tertiary)"
            >
              {page.problem.message}
            </p>
          </div>
          {#if branchLabel}
            <span
              class="flex w-full min-w-0 gap-1 overflow-hidden whitespace-nowrap rounded-lg bg-[var(--wash-2)] px-3 py-2 text-(--solus-text-secondary) shadow-[shadow:inset_0_0_0_0.5px_var(--hairline-strong)]"
            >
              <span class="shrink-0">Served from</span>
              <MiddleTruncate value={branchLabel} />
            </span>
          {/if}
          <div class="flex items-center gap-2">
            {#if page.problem.kind === "surface-crashed" && usesNativeSurface}
              <Button size="sm" onclick={() => nativeSurfaces.reload(pageKey)}>
                Reload browser
              </Button>
            {/if}
            {#if !watchOnly && page.problem.kind !== "surface-crashed"}
              <Button size="sm" onclick={onReload}>Retry</Button>
            {/if}
            {#if page.problem.kind === "target-unreachable"}
              <span class="text-(--solus-text-tertiary)">
                Solus does not run this server, so the page reloads itself once
                the port answers again.
              </span>
            {/if}
          </div>
        </div>
      </div>
    {/if}

    {#key flashKey}
      {#if captureCount > 0}
        <div
          class="browser-flash pointer-events-none absolute inset-0 z-30 rounded-xl bg-white"
        ></div>
        <div
          class="browser-flash pointer-events-none absolute inset-1.5 z-30 rounded-lg shadow-[shadow:0_0_0_2px_var(--primary)]"
        ></div>
      {/if}
    {/key}

    {#if resizable}
      <button
        type="button"
        class="absolute z-20 rounded-full bg-[var(--hairline-strongest)] transition-colors hover:bg-[var(--primary)] focus-visible:bg-[var(--primary)] focus-visible:outline-none top-1/2 -right-2 h-11 w-1 -translate-y-1/2 cursor-ew-resize"
        aria-label="Resize the viewport width"
        onpointerdown={(event) => startResize("east", event)}
        onkeydown={(event) => nudge("east", event)}
      ></button>
      <button
        type="button"
        class="absolute z-20 rounded-full bg-[var(--hairline-strongest)] transition-colors hover:bg-[var(--primary)] focus-visible:bg-[var(--primary)] focus-visible:outline-none -bottom-2 left-1/2 h-1 w-11 -translate-x-1/2 cursor-ns-resize"
        aria-label="Resize the viewport height"
        onpointerdown={(event) => startResize("south", event)}
        onkeydown={(event) => nudge("south", event)}
      ></button>
      <button
        type="button"
        class="absolute z-20 rounded-full bg-[var(--hairline-strongest)] transition-colors hover:bg-[var(--primary)] focus-visible:bg-[var(--primary)] focus-visible:outline-none -right-2 -bottom-2 size-2.5 cursor-nwse-resize"
        aria-label="Resize the viewport"
        onpointerdown={(event) => startResize("southeast", event)}
        onkeydown={(event) => nudge("southeast", event)}
      ></button>
    {/if}

    {#if annotation && !usesNativeSurface}
      <div
        class="absolute inset-0 z-20"
        class:pointer-events-auto={annotationBlocksSurface}
        class:pointer-events-none={!annotationBlocksSurface}
      >
        {@render annotation(fit.scale)}
      </div>
    {/if}
    </div>

    {#if page.viewport.mode !== "fill"}
      <span
        class="pointer-events-none absolute top-3 right-3.5 rounded-full bg-[color-mix(in_oklch,var(--background)_82%,transparent)] px-2.5 py-0.5 text-(--solus-text-tertiary) tabular-nums shadow-[shadow:0_0_0_0.5px_var(--hairline-strong)] backdrop-blur-md"
      >
        {statedViewport.width} × {statedViewport.height}{fit.scale > 0 &&
        fit.scale < 1
          ? ` · ${Math.round(fit.scale * 100)}%`
          : ""}
      </span>
    {/if}
  </div>

</div>

<style>
  .browser-flash {
    animation: browser-flash 420ms ease-out forwards;
  }

  @keyframes browser-flash {
    from {
      opacity: 0;
    }
    14% {
      opacity: 0.9;
    }
    to {
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .browser-flash {
      animation: none;
      opacity: 0;
    }
  }
</style>
