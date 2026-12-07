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
  import { requestInputFocus } from "../../lib/inputFocus";
  import DraftRow from "./DraftRow.svelte";
  import SidebarSectionHeader from "./SidebarSectionHeader.svelte";
  import SidebarListSkeleton from "./SidebarListSkeleton.svelte";
  import type { SidebarFolder } from "./lib/sidebar-project-folders";
  import { sidebarListMotion } from "./lib/sidebar-list-motion.svelte";
  import { groupSidebarListItems, sidebarListOrderKey, type SidebarListItem, type SidebarListRow } from "./lib/sidebar-list-items";
  import { treeKeyIntent, type TreeRowState } from "./lib/task-tree-keys";
  import { dropMove, keyboardMove } from "./lib/sidebar-row-reorder.svelte";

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
  const list = $derived(groupSidebarListItems(items));

  async function toggleCompletedShelf() {
    onToggleSection("completed");
    await tick();
    scrollEl?.querySelector('[data-sidebar-shelf="completed"]')?.scrollIntoView({ block: "nearest" });
  }

  function parentRowIndex(rows: HTMLElement[], focused: HTMLElement, index: number): number {
    if (focused.dataset.folderKey !== undefined) return -1;
    if (focused.dataset.nestedSession !== undefined) {
      return rows.findLastIndex((row, at) => at < index && row.dataset.rowKey !== undefined);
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
      isFolderReveal: focused.hasAttribute("data-folder-reveal"),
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

  function dragOverRow(event: DragEvent & { currentTarget: EventTarget & HTMLDivElement }, item: SidebarListItem) {
    if (!rowReorder?.sourceKey) return;
    const move = dropMove(items, rowReorder.sourceKey, item, event.clientY, event.currentTarget.getBoundingClientRect());
    if (!move) {
      rowReorder.pending = null;
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const pending = rowReorder.pending?.destination;
    if (pending?.targetKey !== move.destination.targetKey || pending.placement !== move.destination.placement) rowReorder.pending = move;
  }

  function dropOnRow(event: DragEvent) {
    const move = rowReorder?.pending;
    if (!move) return;
    event.preventDefault();
    event.stopPropagation();
    rowReorder?.end();
    onMoveRow?.(move);
    requestInputFocus();
  }

  function leaveList(event: DragEvent) {
    if (rowReorder?.pending && !(event.relatedTarget instanceof Node && treeEl?.contains(event.relatedTarget))) rowReorder.pending = null;
  }

  function handleTreeKeydown(event: KeyboardEvent) {
    if (moveFocusedRow(event)) return;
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

        <div
          data-folder={item.folderKey}
          data-sidebar-row-key={item.session.key}
          data-sidebar-section={scrollsWithinShelf ? undefined : item.section}
          class="relative -mx-2 px-2 [content-visibility:auto] [overflow-clip-margin:0.5rem] {item.section === 'completed' ? 'opacity-80' : ''}"
          style:contain-intrinsic-size={item.folderKey === undefined && (item.section === 'sessions' ||
          item.section === 'shared' ||
          item.section === 'working')
            ? `auto ${rowHeightHint}px`
            : 'auto 36px'}
          ondragover={(event) => dragOverRow(event, item)}
          ondrop={dropOnRow}
        >
          {@render taskRow(item.session, item.folderKey !== undefined)}
          {#if rowReorder?.pending?.destination.targetKey === item.session.key}
            <div
              class="pointer-events-none absolute inset-x-3 h-0.5 rounded-full bg-primary {rowReorder.pending.destination.placement === 'before' ? '-top-0.5' : '-bottom-0.5'}"
              aria-hidden="true"
            ></div>
          {/if}
        </div>
      {/if}
    {/each}
  </div>
{/snippet}



<div class="@container-size relative h-full" data-sidebar-motion-layer bind:this={treeEl} role="tree" tabindex="-1" aria-label="Sessions" onkeydown={handleTreeKeydown} ondragleave={leaveList} ondragend={() => rowReorder?.end()}>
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
