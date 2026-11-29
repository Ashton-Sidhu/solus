<script module lang="ts">
  import type { Snippet } from "svelte";
  import type { PinnedSession } from "@solus/contracts/types";
  import type { DraftRow as DraftRowModel } from "./lib/draft-list";
  import type { SidebarSection } from "./lib/sidebar-list-items";
  import type { SidebarSession } from "./lib/sidebar-rows";

  /** What both sidebar views hand the list unchanged: how a row renders and
   *  what the rows' own actions do. */
  export interface SidebarListShared {
    scrollEl: HTMLElement | undefined;
    motionMs: number;
    /** The height of a full row on the person's row layout, in px, for a row
     *  the list has not painted yet. */
    rowHeightHint: number;
    isLoading: boolean;
    /** Draws a row; the flag says it sits in a project folder. */
    taskRow: Snippet<[SidebarSession, boolean]>;
    /** Draws a pinned session with no open conversation. */
    pinnedRow: Snippet<[PinnedSession]>;
    onOpenDraft: (draft: DraftRowModel) => void;
    onDiscardDraft: (draft: DraftRowModel) => void;
    onDragDraft?: (event: DragEvent, draft: DraftRowModel) => void;
    onToggleSection: (section: SidebarSection) => void;
    /** ⌫ on a row: the row's X. `rowKey` is absent on a session listed
     *  under a row. */
    onCloseRow: (target: { rowKey?: string; tabId?: string }) => void;
    /** → and ← on a row that started sessions: unfold or fold them. */
    onNestedOpenChange: (rowKey: string, isOpen: boolean) => void;
  }
</script>

<script lang="ts">
  import { tick } from "svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import DraftRow from "./DraftRow.svelte";
  import SidebarSectionHeader from "./SidebarSectionHeader.svelte";
  import SidebarListSkeleton from "./SidebarListSkeleton.svelte";
  import type { SidebarFolder } from "./lib/sidebar-project-folders";
  import { sidebarListMotion } from "./lib/sidebar-list-motion.svelte";
  import { groupSidebarListItems, sidebarListOrderKey, type SidebarListItem, type SidebarListRow } from "./lib/sidebar-list-items";
  import { treeKeyIntent, type TreeRowState } from "./lib/task-tree-keys";

  /**
   * The sidebar's one list, as both views draw it: drafts, rows, section
   * headers, and in the project view the folder headers. A view decides the
   * entries; this draws them, animates a change of order, and answers the keys.
   */
  interface Props extends SidebarListShared {
    items: SidebarListItem[];
    /** The project view's folder header. */
    folderHeader?: Snippet<[SidebarFolder]>;
    onFolderOpenChange?: (folderKey: string, isOpen: boolean) => void;
    onToggleSessionPreview?: (folderKey: string) => void;
  }
  let {
    items,
    scrollEl,
    motionMs,
    rowHeightHint,
    isLoading,
    taskRow,
    pinnedRow,
    folderHeader,
    onOpenDraft,
    onDiscardDraft,
    onDragDraft,
    onToggleSection,
    onCloseRow,
    onNestedOpenChange,
    onFolderOpenChange,
    onToggleSessionPreview,
  }: Props = $props();

  let treeEl: HTMLDivElement | undefined = $state();
  const list = $derived(groupSidebarListItems(items));

  async function toggleCompletedShelf() {
    onToggleSection("completed");
    await tick();
    scrollEl?.querySelector('[data-sidebar-shelf="completed"]')?.scrollIntoView({ block: "nearest" });
  }

  /** Where ← lands, or -1. A session listed under a row has no key of its
   *  own; its parent is the nearest row above it. A row or a draft in a
   *  project folder climbs to the folder. A folder and a top-level row have
   *  no parent. */
  function parentRowIndex(rows: HTMLElement[], focused: HTMLElement, index: number): number {
    if (focused.dataset.folderKey !== undefined) return -1;
    if (focused.dataset.nestedSession !== undefined) {
      return rows.findLastIndex((row, at) => at < index && row.dataset.rowKey !== undefined);
    }
    const memberOf = focused.closest<HTMLElement>("[data-folder]")?.dataset.folder;
    return memberOf === undefined ? -1 : rows.findIndex((row) => row.dataset.folderKey === memberOf);
  }

  /** What the focused row says about itself, read off the DOM. A folder and a
   *  row that started sessions both carry `aria-expanded`; the folder key or
   *  the task key says which it is. */
  function focusedRowState(rows: HTMLElement[], focused: HTMLElement, index: number): TreeRowState {
    const parentIndex = parentRowIndex(rows, focused, index);
    const expanded = focused.getAttribute("aria-expanded");
    const isOpen = expanded === null ? undefined : expanded === "true";
    return {
      index,
      parentIndex: parentIndex < 0 ? null : parentIndex,
      folderOpen: focused.dataset.folderKey === undefined ? undefined : isOpen,
      nestedOpen: focused.dataset.rowKey === undefined ? undefined : isOpen,
      isFolderReveal: focused.hasAttribute("data-folder-reveal"),
    };
  }

  /** The list drives itself off the DOM rather than a mirrored index: the rows
   *  it can move between are exactly the ones currently rendered, so a
   *  collapsed section, a closed folder, or a filtered project needs no
   *  bookkeeping here. */
  function handleTreeKeydown(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey || !treeEl) return;

    const rows = [...treeEl.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    const focused =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[role="treeitem"]')
        : null;
    const index = focused ? rows.indexOf(focused) : -1;
    if (index < 0) return;

    const rowKey = focused!.dataset.rowKey;
    const folderKey = focused!.dataset.folderKey;
    const intent = treeKeyIntent(event.key, focusedRowState(rows, focused!, index), rows.length);
    if (!intent) return;
    event.preventDefault();

    switch (intent.kind) {
      case "focus":
        rows[intent.index]?.focus();
        break;
      case "enterPane":
        requestInputFocus();
        break;
      case "close":
        onCloseRow({ rowKey, tabId: focused!.dataset.tabId });
        break;
      case "setFolderOpen":
        if (folderKey !== undefined) onFolderOpenChange?.(folderKey, intent.isOpen);
        break;
      case "setNestedOpen":
        if (rowKey !== undefined) onNestedOpenChange(rowKey, intent.isOpen);
        break;
    }
  }
</script>

{#snippet rows(listItems: SidebarListRow[], scrollsWithinShelf: boolean)}
  <div
    class="relative flex flex-col gap-[0.1875rem]"
    {@attach (element) => sidebarListMotion(
      () => sidebarListOrderKey(listItems),
      () => motionMs,
      () => scrollsWithinShelf ? element.parentElement ?? undefined : scrollEl,
    )(element)}
  >
    {#each listItems as item (item.key)}
      {#if item.kind === "draft"}
        <div data-folder={item.folderKey}>
          <DraftRow
            row={item.draft}
            inFolder={item.folderKey !== undefined}
            onSelect={() => onOpenDraft(item.draft)}
            onDiscard={() => onDiscardDraft(item.draft)}
            onDragStart={onDragDraft ? (event) => onDragDraft(event, item.draft) : undefined}
          />
        </div>
      {:else if item.kind === "drafts-divider"}
        <div class="my-[0.3125rem] h-px bg-sidebar-border/50" aria-hidden="true"></div>
      {:else if item.kind === "folder"}
        {@render folderHeader?.(item.folder)}
      {:else if item.kind === "folder-reveal"}
        <button
          type="button"
          role="treeitem"
          data-folder={item.folderKey}
          data-folder-reveal
          aria-expanded={item.showsAllSessions}
          aria-selected="false"
          class="flex h-8 cursor-pointer items-center rounded-lg pl-8 text-left text-workspace-chrome text-muted-foreground hover:bg-[color-mix(in_oklch,var(--foreground)_3.5%,transparent)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
          onclick={() => onToggleSessionPreview?.(item.folderKey)}
        >
          {item.showsAllSessions ? "Show less" : `Show ${item.hiddenCount} more`}
        </button>
      {:else if item.kind === "pinned"}
        <div data-sidebar-section="pinned" data-slot="session-row" class="-mx-2 px-2">
          {@render pinnedRow(item.pin)}
        </div>
      {:else}
        <!-- `content-visibility: auto` contains each row, so a change in
             one row never lays out the whole window, and rows below the
             fold skip style and layout. The intrinsic size matches the
             row, so a row does not shift the list when it paints. The row
             reaches past this box (`-mx-2`, hover shadow, focus ring); the
             padding and the clip margin keep that inside paint
             containment. -->
        <!-- The row key names the session in every section and shape, so the
             list motion can glide it from one section list to another. -->
        <div
          data-folder={item.folderKey}
          data-sidebar-row-key={item.session.key}
          data-sidebar-section={scrollsWithinShelf ? undefined : item.section}
          class="-mx-2 px-2 [content-visibility:auto] [overflow-clip-margin:0.5rem] {item.section === 'completed' ? 'opacity-80' : ''}"
          style:contain-intrinsic-size={item.folderKey === undefined && (item.section === 'sessions' ||
          item.section === 'shared' ||
          item.section === 'working')
            ? `auto ${rowHeightHint}px`
            : 'auto 36px'}
        >
          {@render taskRow(item.session, item.folderKey !== undefined)}
        </div>
      {/if}
    {/each}
  </div>
{/snippet}

<!-- Size each shelf against the scroll viewport. The tree can still grow with its content. -->
<!-- The motion layer: a session that changes section glides over the lists
     here, because each list clips its rows to its own scroller. -->
<div class="@container-size relative h-full" data-sidebar-motion-layer bind:this={treeEl} role="tree" tabindex="-1" aria-label="Sessions" onkeydown={handleTreeKeydown}>
  <div class="flex min-h-full flex-col">
    {@render rows(list.mainRows, false)}
    {#if isLoading}
      <SidebarListSkeleton />
    {/if}
    {#if list.shelves.length > 0}
      <div class="mt-auto flex shrink-0 flex-col gap-2 pt-2">
        {#each list.shelves as { header, rows: shelfRows } (header.key)}
          <div data-sidebar-shelf={header.section} class="flex max-h-[max(33cqh,4.5rem)] shrink-0 flex-col gap-[0.1875rem]">
            <SidebarSectionHeader
              section={header.section}
              count={header.count}
              isOpen={header.isOpen}
              canToggle={header.canToggle}
              onToggle={header.section === "completed" ? toggleCompletedShelf : () => onToggleSection(header.section)}
            />
            {#if shelfRows.length > 0}
              <!-- The shelf scrolls on its own, so it clips: its padding is the
                   room the selected and hovered plate's ring and shadow need
                   (0.5rem past the row, then 6px of blur, 2px down), the room a
                   main-list row gets from `overflow-clip-margin`. The negative
                   margins give the room back, so the rows keep their place. -->
              <div data-sidebar-section={header.section} class="-mx-3.5 -mt-1 -mb-2 min-h-0 overflow-y-auto px-3.5 pt-1 pb-2">
                {@render rows(shelfRows, true)}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>
