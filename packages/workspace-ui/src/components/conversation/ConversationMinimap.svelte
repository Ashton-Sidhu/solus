<script lang="ts">
  import { untrack } from "svelte";
  import { getSettingsContext } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { getOwnerWindow } from "../../lib/owner-window";
  import { hasRoomForRail, minimapIndex, minimapRange, type NavItem } from "./lib/minimap";
  import { createMinimapMotion } from "./lib/minimap-motion";

  let {
    items, scrollEl, isActive, topInset, prepareNavigate, topForMessage, geometryRevision,
  }: {
    items: NavItem[];
    scrollEl: HTMLElement | null;
    isActive: boolean;
    topInset: number;
    prepareNavigate: (id: string, offset: number | undefined, cancelled: () => boolean) => Promise<void>;
    topForMessage: (id: string) => number | undefined;
    geometryRevision: number;
  } = $props();

  const instructionsId = $props.id();
  const settings = getSettingsContext();
  const view = getOwnerWindow();
  let paneWidth = $state(0);
  let viewport = $state(0);
  let rail = $state<HTMLButtonElement>();
  let height = $state(0);
  let current = $state(0);
  let first = $state(0);
  let last = $state(0);
  let preview = $state<number | null>(null);
  let motion: ReturnType<typeof createMinimapMotion> | undefined;
  const visible = $derived(
    isActive && items.length >= 3 && hasRoomForRail(paneWidth, settings.conversationWidth),
  );

  // Compress the marks on long threads, keeping the full set of messages selectable.
  const count = $derived(Math.min(items.length, Math.max(2, 1 + Math.floor((height - 8) / 5))));
  const mark = (index: number) => minimapIndex(index / (items.length - 1), count);
  const activeMark = $derived(mark(current));
  const firstMark = $derived(mark(first));
  const lastMark = $derived(mark(last));
  const previewMark = $derived(preview === null ? -1 : mark(preview));
  const selected = $derived(preview ?? current);

  let frame = 0;
  function scheduleRecompute() {
    if (frame) return;
    frame = view.requestAnimationFrame(() => {
      frame = 0;
      const el = scrollEl;
      if (!el || !visible) return;
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
      ({ first, last, current } = minimapRange(items, topForMessage, el.scrollTop, viewport, atBottom));
    });
  }

  $effect(() => {
    const el = scrollEl;
    if (!el || !isActive) return;
    const observer = new view.ResizeObserver(([entry]) => {
      paneWidth = entry.contentRect.width;
    });
    observer.observe(el);
    el.addEventListener("scroll", scheduleRecompute, { passive: true });
    return () => {
      view.cancelAnimationFrame(frame);
      frame = 0;
      observer.disconnect();
      el.removeEventListener("scroll", scheduleRecompute);
    };
  });

  $effect(() => {
    if (!visible || !scrollEl || !rail) return;
    motion = createMinimapMotion(scrollEl, rail);
    return () => {
      motion?.destroy();
      motion = undefined;
      preview = null;
    };
  });

  $effect(() => {
    if (!visible || !scrollEl) return;
    void items;
    void geometryRevision;
    void viewport;
    untrack(scheduleRecompute);
  });

  function indexAt(y: number) {
    if (!rail) return current;
    const bounds = rail.getBoundingClientRect();
    return minimapIndex((y - bounds.top - 4) / (bounds.height - 8), items.length);
  }

  function navigate(event: MouseEvent) {
    const item = items[event.detail ? indexAt(event.clientY) : selected];
    if (!item || !motion) return;
    const top = topForMessage(item.id);
    if (top === undefined) return;
    void motion.jump(item.id, top, Math.max(24, topInset + 4), (offset, cancelled) =>
      prepareNavigate(item.id, offset, cancelled),
    );
    if (event.detail) requestInputFocus();
  }

  function keydown(event: KeyboardEvent) {
    switch (event.key) {
      case "ArrowUp": preview = Math.max(0, selected - 1); break;
      case "ArrowDown": preview = Math.min(items.length - 1, selected + 1); break;
      case "Home": preview = 0; break;
      case "End": preview = items.length - 1; break;
      case "Escape": preview = null; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
</script>

{#if visible}
  <div
    class="pointer-events-none absolute top-0 left-4 z-20 flex w-10 items-center"
    style:bottom="var(--solus-composer-inset, 0px)"
    bind:clientHeight={viewport}
  >
    <button
      bind:this={rail}
      bind:clientHeight={height}
      data-slot="conversation-minimap"
      type="button"
      class="pointer-events-auto relative max-h-[80%] w-full cursor-pointer rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style:height="{items.length * 8}px"
      aria-label="Jump to message {selected + 1} of {items.length}, {items[selected]?.label ?? ''}"
      aria-describedby={instructionsId}
      onmousemove={(event) => preview = indexAt(event.clientY)}
      onmouseleave={() => preview = null}
      onfocus={() => { if (rail?.matches(':focus-visible')) preview = current; }}
      onblur={() => preview = null}
      onkeydown={keydown}
      onclick={navigate}
    >
      {#each { length: count } as _, index}
        {@const distance = previewMark < 0 ? Infinity : Math.abs(index - previewMark)}
        <span
          aria-hidden="true"
          class="pointer-events-none absolute left-1.5 h-0.5 w-6 origin-left -translate-y-1/2 rounded-full bg-(--solus-text-primary) motion-safe:transition-[transform,opacity] motion-safe:duration-150 motion-safe:ease-out"
          style:top="{4 + index * (height - 8) / (count - 1)}px"
          style:transform="scaleX({distance === 0 ? 1 : distance === 1 ? 0.72 : distance === 2 ? 0.52 : index === activeMark ? 0.5 : 0.4167})"
          style:opacity={index === activeMark || distance === 0 ? 1 : index >= firstMark && index <= lastMark ? 0.58 : 0.27}
        ></span>
      {/each}
      {#if preview !== null && items[preview]}
        <span
          aria-hidden="true"
          class="pointer-events-none absolute left-full block w-max max-w-72 -translate-y-1/2 rounded-xl border border-(--solus-container-border) bg-(--solus-container-bg) px-3 py-2 text-workspace-chrome text-(--solus-text-primary) shadow-(--solus-card-shadow-collapsed)"
          style:top="{4 + preview * (height - 8) / (items.length - 1)}px"
        >
          <span class="line-clamp-3 wrap-anywhere">{items[preview].label}</span>
        </span>
      {/if}
    </button>
    <span class="sr-only" id={instructionsId}>Use the up and down arrows to choose a message, then press Enter to jump.</span>
  </div>
{/if}
