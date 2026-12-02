<script lang="ts">
  import { FolderPlus as FolderIcon, Plus as PlusIcon, Search as SearchIcon } from "@lucide/svelte";
  import { isDarkSkyScene, type SkyScene } from "../../lib/sky-scene";
  import SidebarBrand from "./SidebarBrand.svelte";
  import SidebarRow from "./SidebarRow.svelte";
  import SidebarSectionHeader from "./SidebarSectionHeader.svelte";
  import SidebarSky from "./SidebarSky.svelte";
  import { SKY_HEADER_DROP_REM } from "./lib/sidebar-sky";
  import { SIDEBAR_MIN_WIDTH } from "../layout/lib/workspace-body";
  import type { SidebarRowLayout } from "./lib/sidebar-row-layout";
  import { getSettingsContext } from "../../contexts";
  import { sidebarRowActionsOf } from "./lib/sidebar-row-hover";
  import { clampPreviewWidth, sidebarRowPinnedPreviews, type SidebarRowPreview } from "./lib/sidebar-row-preview";
  import type { SidebarSession } from "./lib/sidebar-rows";

  /**
   * The Session rows dialog's preview: a copy of the sidebar at its own width
   * and on its own ground, so a layout is judged where it will live. The sky
   * and the Solus mark, the pins, the session rows, and the shelf headers are
   * the sidebar's real components on sample sessions; the search row is a
   * drawn copy. A pointer on a row shows its hover actions and its tooltip,
   * as the person set them, but nothing here opens, reads a host, or saves:
   * every handler does nothing.
   */
  interface Props {
    layout: SidebarRowLayout;
    previews: readonly SidebarRowPreview[];
    /** The sky over the title bar, or none. */
    scene: SkyScene | null;
  }

  let { layout, previews, scene }: Props = $props();

  // The width the person dragged the preview to, in px; null fills the card.
  // It lets them see the row's width steps (the host name, the status word)
  // at the widths the sidebar takes. The preview's own, never saved.
  let width = $state<number | null>(null);
  let room = $state(0);
  // The list's content box: the width the rows' container queries measure,
  // in the preview as in the sidebar.
  let listBox = $state<DOMRectReadOnly | undefined>();
  let drag: { pointerId: number; startX: number; startWidth: number } | null = null;
  const shownWidth = $derived(width ?? room);

  function resizeTo(next: number) {
    width = clampPreviewWidth(next, SIDEBAR_MIN_WIDTH, room);
  }

  function handleKeydown(event: KeyboardEvent) {
    const step = event.shiftKey ? 40 : 8;
    if (event.key === "ArrowLeft") resizeTo(shownWidth - step);
    else if (event.key === "ArrowRight") resizeTo(shownWidth + step);
    else if (event.key === "Home") resizeTo(SIDEBAR_MIN_WIDTH);
    else if (event.key === "End") width = null;
    else return;
    event.preventDefault();
  }

  const settings = getSettingsContext();
  const actions = $derived(sidebarRowActionsOf(settings.sidebarRowActions));
  const pins = sidebarRowPinnedPreviews();
  const listed = $derived(previews.filter((preview) => !preview.isWorking));
  const working = $derived(previews.filter((preview) => preview.isWorking));
  const noop = () => {};
</script>

{#snippet row(task: SidebarSession, preview: SidebarRowPreview | null)}
  <div class="-mx-2 px-2">
    <SidebarRow
      {task}
      {layout}
      {actions}
      isSample
      prChip={preview?.prChip ?? null}
      prChoices={preview?.prChoices ?? []}
      onPath={preview?.isCurrent ?? false}
      sessions={preview?.sessions ?? []}
      isGuest={false}
      isPinned={preview === null}
      onTogglePin={preview === null ? noop : undefined}
      nestedSessions={preview?.nestedSessions ?? []}
      isNestedOpen={false}
      onToggleNested={noop}
      onScreenTabId={null}
      renamingTabId={null}
      isTooltipQuiet={false}
      sampleHost={preview?.host ?? null}
      onSelect={noop}
      onStartRename={noop}
      onRename={noop}
      onRenameCancel={noop}
      onMore={noop}
      canSnooze={false}
      onSnooze={noop}
      onWake={noop}
      onComplete={noop}
      onClose={noop}
      onOpenPr={noop}
      onSelectSession={noop}
      onMoreSession={noop}
      onCloseSession={noop}
    />
  </div>
{/snippet}

<div class="relative flex min-h-0 flex-1" bind:clientWidth={room}>
<!-- The sky reads where the brand sits, as it does in the sidebar's title
     bar; this card has no window inset to subtract. -->
<div
  class="relative isolate flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[1.125rem] bg-(--solus-sidebar-bg) shadow-[0_0_0_1px_color-mix(in_oklch,var(--foreground)_8%,transparent),0_12px_32px_color-mix(in_oklch,var(--foreground)_12%,transparent)] [--side-panel-window-inset:0px] [--solus-sidebar-brand-left:1rem] {width === null ? '' : 'flex-none'}"
  style:width={width === null ? undefined : `${width}px`}
>
  {#if scene}
    <SidebarSky {scene} />
  {/if}
  <div class="flex h-10 shrink-0 items-center px-4" aria-hidden="true">
    <SidebarBrand onDarkSky={scene !== null && isDarkSkyScene(scene)} />
  </div>

  <!-- The list, as the sidebar orders it: search, pins, sessions, then the shelves. -->
  <div
    class="@container flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2.5"
    bind:contentRect={listBox}
    style:margin-top={scene ? `${SKY_HEADER_DROP_REM}rem` : undefined}
    role="group"
    aria-label="Preview of session rows"
  >
    <div class="flex h-9 shrink-0 items-center gap-2 pr-1.5 pl-2.5 text-(--solus-text-tertiary)" aria-hidden="true">
      <SearchIcon size={15} class="shrink-0" />
      <span class="flex-1 text-workspace-chrome">Search</span>
      <FolderIcon size={15} class="shrink-0" />
      <PlusIcon size={15} class="shrink-0" />
    </div>
    <div class="mb-1 flex flex-col gap-[0.1875rem] px-2">
      {#each pins as pin (pin.id)}
        {@render row(pin, null)}
      {/each}
    </div>
    <div class="flex flex-col gap-[0.1875rem] px-2">
      {#each listed as preview (preview.task.id)}
        {@render row(preview.task, preview)}
      {/each}
    </div>
    <div class="min-h-3 flex-1"></div>
    <div class="flex flex-col gap-[0.1875rem] px-2">
      <SidebarSectionHeader section="working" count={working.length} isOpen canToggle onToggle={noop} />
      {#each working as preview (preview.task.id)}
        {@render row(preview.task, preview)}
      {/each}
      <SidebarSectionHeader section="snoozed" count={4} isOpen={false} canToggle onToggle={noop} />
      <SidebarSectionHeader section="completed" count={64} isOpen={false} canToggle onToggle={noop} />
    </div>
  </div>
</div>
<!-- The resize handle sits outside the card, on its right edge.
     Double-click, or End, fills the card again. A focusable separator is the
     ARIA splitter pattern; Svelte counts every separator as static. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  role="separator"
  aria-orientation="vertical"
  aria-label="Preview width"
  aria-valuemin={SIDEBAR_MIN_WIDTH}
  aria-valuemax={Math.round(room)}
  aria-valuenow={Math.round(shownWidth)}
  aria-valuetext="{Math.round(shownWidth)} pixels"
  tabindex="0"
  title="Drag to try the sidebar narrower"
  class="group/resize absolute inset-y-0 z-10 w-3 -translate-x-1/2 cursor-col-resize touch-none select-none focus-visible:outline-none pointer-coarse:w-6"
  style:left="{shownWidth}px"
  onpointerdown={(event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, startX: event.clientX, startWidth: shownWidth };
  }}
  onpointermove={(event) => {
    if (drag?.pointerId === event.pointerId) resizeTo(drag.startWidth + event.clientX - drag.startX);
  }}
  onpointerup={() => (drag = null)}
  onpointercancel={() => (drag = null)}
  onlostpointercapture={() => (drag = null)}
  ondblclick={() => (width = null)}
  onkeydown={handleKeydown}
>
  {#if width !== null && listBox}
    <span class="pointer-events-none absolute top-1/2 left-full ml-1 -translate-y-1/2 rounded-md bg-(--solus-popover-bg) px-1.5 py-0.5 text-[12px] leading-4 whitespace-nowrap tabular-nums text-(--solus-text-secondary) opacity-0 shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_12%,transparent),0_1px_2px_color-mix(in_oklch,var(--foreground)_8%,transparent)] transition-opacity duration-150 group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100 group-active/resize:opacity-100 motion-reduce:transition-none" aria-hidden="true">{Math.round(listBox.width)}px</span>
  {/if}
  <!-- The card's own edge lights up: nothing shows at rest, as with the
       sidebar's resize handle. It stops short of the rounded corners. -->
  <span
    class="pointer-events-none absolute inset-y-[1.125rem] left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors duration-150 group-hover/resize:bg-border group-focus-visible/resize:bg-primary/60 group-active/resize:bg-primary/60 motion-reduce:transition-none"
    aria-hidden="true"
  ></span>
</div>
</div>
