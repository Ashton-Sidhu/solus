<script module lang="ts">
  import type { Snippet } from "svelte";
  import type { PinnedSession } from "@solus/contracts/types";
  import type { DraftRow as DraftRowModel } from "./lib/draft-list";
  import type { SidebarSection } from "./lib/sidebar-list-items";
  import type { SidebarSession } from "./lib/sidebar-rows";
  import type { SidebarRowMove, SidebarRowReorder } from "./lib/sidebar-row-reorder.svelte";

  export interface SidebarListShared {
    scrollEl: HTMLElement | undefined;
    motionMs: number;
    rowHeightHint: number;
    isLoading: boolean;
    taskRow: Snippet<[SidebarSession, boolean]>;
    pinnedRow: Snippet<[PinnedSession]>;
    onOpenDraft: (draft: DraftRowModel) => void;
    onDiscardDraft: (draft: DraftRowModel) => void;
    onDragDraft?: (event: DragEvent, draft: DraftRowModel) => void;
    onToggleSection: (section: SidebarSection) => void;
    onCloseRow: (target: { rowKey?: string; tabId?: string }) => void;
    onNestedOpenChange: (rowKey: string, isOpen: boolean) => void;
    rowReorder?: SidebarRowReorder;
    onMoveRow?: (move: SidebarRowMove) => void;
  }
</script>

<script lang="ts">
  import { getSessionSidebarStore } from "../../contexts";
  import { onMount, tick } from "svelte";
  import { fade } from "svelte/transition";
  import { requestInputFocus } from "../../lib/inputFocus";
  import DraftRow from "./DraftRow.svelte";
  import { hiddenGroupStatus } from "./lib/session-tree";
  import SidebarSectionHeader from "./SidebarSectionHeader.svelte";
  import SidebarListSkeleton from "./SidebarListSkeleton.svelte";
  import type { SidebarFolder } from "./lib/sidebar-project-folders";
  import { sidebarListMotion } from "./lib/sidebar-list-motion.svelte";
  import { groupSidebarListItems, sidebarListOrderKey, type SidebarListItem, type SidebarListRow } from "./lib/sidebar-list-items";
  import { treeKeyIntent, type TreeRowState } from "./lib/task-tree-keys";
  import { dragMoveAt, isSameMove, keyboardMove, landRow, measureRowDrag, previewRowMove } from "./lib/sidebar-row-reorder.svelte";

  interface Props extends SidebarListShared {
    items: SidebarListItem[];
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
    rowReorder,
    onMoveRow,
    onFolderOpenChange,
    onToggleSessionPreview,
  }: Props = $props();

  let treeEl: HTMLDivElement | undefined = $state();
  const sidebar = getSessionSidebarStore();
  onMount(() => {
    const rows = () => items.flatMap((item) => item.kind === "session" ? [item.session] : []);
    sidebar.displayedRows = rows;
    return () => { if (sidebar.displayedRows === rows) sidebar.displayedRows = undefined; };
  });
  const list = $derived(groupSidebarListItems(rowReorder?.pending ? previewRowMove(items, rowReorder.pending) : items));
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const shelfFadeMs = $derived(reduceMotion ? 0 : motionMs);

  async function toggleCompletedShelf() {
    onToggleSection("completed");
    await tick();
    scrollEl?.querySelector('[data-sidebar-shelf="completed"]')?.scrollIntoView({ block: "nearest" });
  }

  function parentRowIndex(rows: HTMLElement[], focused: HTMLElement, index: number): number {
    if (focused.dataset.folderKey !== undefined) return -1;
    if (focused.dataset.nestedSession !== undefined || focused.dataset.nestedSessionMore !== undefined) {
      const level = Number(focused.getAttribute("aria-level"));
      return rows.findLastIndex((row, at) => at < index && Number(row.getAttribute("aria-level")) === level - 1);
    }
    const memberOf = focused.closest<HTMLElement>("[data-folder]")?.dataset.folder;
    return memberOf === undefined ? -1 : rows.findIndex((row) => row.dataset.folderKey === memberOf);
  }

  function focusedRowState(rows: HTMLElement[], focused: HTMLElement, index: number): TreeRowState {
    const parentIndex = parentRowIndex(rows, focused, index);
    const expanded = focused.getAttribute("aria-expanded");
    const isOpen = expanded === null ? undefined : expanded === "true";
    return {
      index,
      parentIndex: parentIndex < 0 ? null : parentIndex,
      folderOpen: focused.dataset.folderKey === undefined ? undefined : isOpen,
      nestedOpen: focused.dataset.rowKey === undefined ? undefined : isOpen,
      isFolderReveal: focused.matches("[data-folder-reveal], [data-nested-session-more]"),
    };
  }

  function moveFocusedRow(event: KeyboardEvent): boolean {
    if (!onMoveRow || !event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return false;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
    const rowKey = event.target instanceof Element ? event.target.closest<HTMLElement>('[role="treeitem"]')?.dataset.rowKey : undefined;
    const move = rowKey === undefined ? null : keyboardMove(items, rowKey, event.key === "ArrowUp" ? "up" : "down");
    if (!move) return false;
    event.preventDefault();
    onMoveRow(move);
    void tick().then(() => treeEl?.querySelector<HTMLElement>(`[role="treeitem"][data-row-key="${CSS.escape(move.rowKey)}"]`)?.focus());
    return true;
  }

  function dragOverList(event: DragEvent) {
    if (!rowReorder?.sourceKey || !treeEl) return;
    rowReorder.layout ??= measureRowDrag(items, rowReorder.sourceKey, treeEl, rowReorder.grabClientY);
    const { isOverSection, move } = rowReorder.layout ? dragMoveAt(rowReorder.layout, event.clientY) : { isOverSection: false, move: null };
    if (isOverSection) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    }
    if (rowReorder.isPlacing !== isOverSection) rowReorder.isPlacing = isOverSection;
    if (!isSameMove(rowReorder.pending, move)) rowReorder.pending = move;
  }

  function dropOnList(event: DragEvent) {
    const rowKey = rowReorder?.sourceKey;
    if (!rowReorder?.isPlacing || !rowKey || !treeEl) return;
    const move = rowReorder.pending;
    event.preventDefault();
    event.stopPropagation();
    rowReorder.end();
    if (move) onMoveRow?.(move);
    landRow(treeEl, rowKey);
    requestInputFocus();
  }

  function leaveList(event: DragEvent) {
    if (!rowReorder?.isPlacing || (event.relatedTarget instanceof Node && treeEl?.contains(event.relatedTarget))) return;
    rowReorder.pending = null;
    rowReorder.isPlacing = false;
  }

  function handleTreeKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.target instanceof HTMLInputElement || moveFocusedRow(event)) return;
    if (!event.key.startsWith("Arrow") && event.key !== "Backspace") return;
    if (event.metaKey || event.ctrlKey || event.altKey || !treeEl) return;

    const rows = [...treeEl.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter(row => !row.closest("[inert]"));
    const focused =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[role="treeitem"]')
        : null;
    const index = focused ? rows.indexOf(focused) : -1;
    if (index < 0) return;

    applyTreeKey(event, rows, focused!, index);
  }

  function applyTreeKey(event: KeyboardEvent, rows: HTMLElement[], focused: HTMLElement, index: number) {
    const { rowKey, folderKey, tabId } = focused.dataset;
    const intent = treeKeyIntent(event.key, focusedRowState(rows, focused, index), rows.length);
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
        onCloseRow({ rowKey, tabId });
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

        <div
          data-folder={item.folderKey}
          data-sidebar-row-key={item.session.key}
          data-sidebar-section={scrollsWithinShelf ? undefined : item.section}
          class="relative -mx-2 px-2 [content-visibility:auto] [overflow-clip-margin:0.5rem] transition-opacity duration-150 {rowReorder?.sourceKey !== item.session.key ? item.section === 'completed' ? 'opacity-80' : '' : rowReorder.isPlacing ? '*:opacity-0 before:pointer-events-none before:absolute before:inset-x-2 before:inset-y-0 before:rounded-lg before:bg-[color-mix(in_oklch,var(--foreground)_2.5%,transparent)] before:shadow-[inset_0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_10%,transparent),inset_0_1px_3px_color-mix(in_oklch,var(--foreground)_6%,transparent)] before:animate-in before:fade-in before:duration-150 motion-reduce:before:animate-none' : 'opacity-40'}"
          style:contain-intrinsic-size={item.folderKey === undefined && (item.section === 'sessions' ||
          item.section === 'shared' ||
          item.section === 'working' ||
          item.section === 'cloud')
            ? `auto ${rowHeightHint}px`
            : 'auto 36px'}
        >
          {@render taskRow(item.session, item.folderKey !== undefined)}
        </div>
      {/if}
    {/each}
  </div>
{/snippet}



<div class="@container-size relative h-full" data-sidebar-motion-layer bind:this={treeEl} role="tree" tabindex="-1" aria-label="Sessions" onkeydown={handleTreeKeydown} ondragover={dragOverList} ondrop={dropOnList} ondragleave={leaveList} ondragend={() => rowReorder?.end()}>
  <div class="flex min-h-full flex-col">
    {@render rows(list.mainRows, false)}
    {#if isLoading && list.mainRows.length === 0 && list.shelves.length === 0}
      <SidebarListSkeleton />
    {/if}
    {#if list.shelves.length > 0}
      <div class="flex shrink-0 flex-col gap-2 pt-2 {list.hasLiveRows ? 'mt-auto' : ''}" in:fade={{ duration: shelfFadeMs }}>
        {#each list.shelves as { header, rows: shelfRows } (header.key)}
          <div data-sidebar-shelf={header.section} in:fade={{ duration: shelfFadeMs }} class="flex shrink-0 flex-col gap-[0.1875rem] {header.section === 'cloud' && !list.hasLiveRows ? '' : 'max-h-[max(33cqh,4.5rem)]'}">
            <SidebarSectionHeader
              section={header.section}
              count={header.count}
              hiddenStatus={header.isOpen || header.section === "working" ? null : hiddenGroupStatus(header.members, (row) => sidebar.nestedSessionsFor(row), shelfRows[0]?.kind === "session" ? shelfRows[0].session.id : null)}
              prCount={sidebar.prSessionCount(header.members)}
              isOpen={header.isOpen}
              canToggle={header.canToggle}
              onToggle={header.section === "completed" ? toggleCompletedShelf : () => onToggleSection(header.section)}
            />
            {#if shelfRows.length > 0}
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
