<script lang="ts">
  import { untrack } from "svelte";
  import { getSettingsContext } from "../../contexts";
  import { afterPaint } from "../../lib/after-paint";
  import { requestInputFocus } from "../../lib/inputFocus";
  import NavigationRail from "../ui/navigation-rail/NavigationRail.svelte";
  import {
    hasRoomForRail,
    indexMinimapNodes,
    pickActiveIndex,
    type NavItem,
  } from "./lib/minimap";

  let {
    items,
    scrollEl,
    isActive,
    windowStart,
    prepareNavigate,
    topForMessage,
    geometryRevision = 0,
  }: {
    items: NavItem[];
    scrollEl: HTMLElement | null;
    isActive: boolean;
    windowStart: number;
    prepareNavigate?: (id: string) => Promise<void>;
    topForMessage?: (id: string) => number | undefined;
    geometryRevision?: number;
  } = $props();

  let paneWidth = $state(0);
  let activeIndex = $state(0);

  const settings = getSettingsContext();
  const visible = $derived(
    items.length >= 3 && hasRoomForRail(paneWidth, settings.conversationWidth),
  );

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let nodeMap = new Map<string, HTMLElement>();
  let firstMountedIndex = -1;

  function rebuildNodeMap() {
    nodeMap = new Map();
    firstMountedIndex = -1;
    if (!scrollEl) return;
    const index = indexMinimapNodes(scrollEl, items);
    nodeMap = index.nodes;
    firstMountedIndex = index.firstMountedIndex;
  }

  function nodeFor(id: string): HTMLElement | null {
    const node = nodeMap.get(id);
    return node?.isConnected ? node : null;
  }

  function recompute() {
    const el = scrollEl;
    if (!el) return;
    if (paneWidth === 0) paneWidth = el.clientWidth;
    if (!visible) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    if (atBottom) {
      activeIndex = Math.max(0, items.length - 1);
      return;
    }
    if (topForMessage) {
      let low = 0;
      let high = items.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        const top = topForMessage(items[mid].id);
        if (top !== undefined && top <= el.scrollTop + 96) low = mid + 1;
        else high = mid;
      }
      activeIndex = Math.max(0, low - 1);
      return;
    }
    const containerTop = el.getBoundingClientRect().top;
    activeIndex = pickActiveIndex(
      items.length,
      (i) => {
        const node = nodeFor(items[i].id);
        return node
          ? node.getBoundingClientRect().top - containerTop
          : null;
      },
      firstMountedIndex,
    );
  }

  let recomputeFrame = 0;
  let recomputeGeneration = 0;
  function scheduleRecompute() {
    if (recomputeFrame) return;
    recomputeFrame = requestAnimationFrame(() => {
      recomputeFrame = 0;
      untrack(recompute);
    });
  }
  function scheduleRecomputeAfterPaint() {
    const generation = ++recomputeGeneration;
    void afterPaint().then(() => {
      if (generation !== recomputeGeneration) return;
      untrack(recompute);
    });
  }

  $effect(() => {
    const el = scrollEl;
    if (!el || !isActive) return;
    let hasPaintedEl = false;
    const handleScroll = () => {
      if (hasPaintedEl) scheduleRecompute();
      else scheduleRecomputeAfterPaint();
    };
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined) paneWidth = width;
      scheduleRecomputeAfterPaint();
    });
    ro.observe(el);
    el.addEventListener("scroll", handleScroll, { passive: true });
    const generation = ++recomputeGeneration;
    void afterPaint().then(() => {
      if (generation !== recomputeGeneration) return;
      hasPaintedEl = true;
    });
    return () => {
      recomputeGeneration++;
      if (recomputeFrame) cancelAnimationFrame(recomputeFrame);
      recomputeFrame = 0;
      ro.disconnect();
      el.removeEventListener("scroll", handleScroll);
    };
  });

  $effect(() => {
    if (!isActive || !scrollEl) return;
    void items;
    void windowStart;
    void geometryRevision;
    untrack(() => {
      if (!topForMessage) rebuildNodeMap();
      if (items.length >= 3) scheduleRecomputeAfterPaint();
    });
  });

  function animateScrollTo(el: HTMLElement, target: number) {
    const clamped = Math.max(0, Math.min(target, el.scrollHeight - el.clientHeight));
    if (reduceMotion) {
      el.scrollTop = clamped;
      return;
    }
    const start = el.scrollTop;
    if (Math.abs(start - clamped) < 1) return;
    const startTime = performance.now();
    const duration = 320;
    const ease = (t: number) => 1 - (1 - t) ** 3;
    const step = (now: number) => {
      const t = Math.min((now - startTime) / duration, 1);
      el.scrollTop = start + (clamped - start) * ease(t);
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  async function goTo(id: string) {
    await prepareNavigate?.(id);
    rebuildNodeMap();
    const el = scrollEl;
    const node = nodeFor(id);
    if (!el || !node) return;
    const target =
      el.scrollTop +
      (node.getBoundingClientRect().top - el.getBoundingClientRect().top) -
      24;
    animateScrollTo(el, target);
    requestInputFocus();
  }
</script>

{#if visible}
  <NavigationRail
    class="left-4 top-[calc(50%-var(--solus-composer-inset,0px)/2)] max-h-[72%]"
    label="Jump to message"
    {items}
    {activeIndex}
    onSelect={goTo}
  />
{/if}
