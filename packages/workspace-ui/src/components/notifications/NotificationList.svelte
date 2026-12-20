<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { createVirtualizer, defaultRangeExtractor } from "@tanstack/svelte-virtual";
  import { ChevronDown, CheckCheck } from "@lucide/svelte";
  import { hubRowKey, type HubRow } from "@solus/client-core/notifications/merge";
  import { Button } from "../ui/button";
  import type { ListSelection } from "../ui/list-page";
  import NotificationListRow from "./NotificationListRow.svelte";
  import type { NotificationAppTile } from "./lib/notification-app-tile";
  import { timelineBlocks, type NotificationGroupSpec } from "./lib/notification-list";

  let {
    groups, selectedKey, openKey, selection, expandedPreview, appTile, isMuted, initialOffset, onScroll, now,
    onSelect, onMarkRead, onToggle, onMore, loadingMore, hasMore, onLoadMore, quickActions: actions, children,
  }: {
    groups: NotificationGroupSpec[];
    selectedKey: string | null;
    openKey: string | null;
    selection: ListSelection;
    expandedPreview: string;
    appTile: (row: HubRow) => NotificationAppTile | null;
    isMuted: (row: HubRow) => boolean;
    onSelect: (key: string) => void;
    onMarkRead: ((keys: string[]) => void) | null;
    onToggle: (group: NotificationGroupSpec) => void;
    onMore: (group: NotificationGroupSpec) => void;
    loadingMore: boolean;
    hasMore: boolean;
    onLoadMore: () => void;
    now: number;
    initialOffset: number;
    onScroll: (offset: number) => void;
    quickActions: Snippet<[HubRow, string]>;
    children: Snippet<[HubRow, string]>;
  } = $props();

  let list = $state<HTMLDivElement | null>(null);
  const blocks = $derived(timelineBlocks(groups));
  const activeIndex = $derived(selectedKey ? blocks.findIndex(block => block.rows.some(row => hubRowKey(row) === selectedKey)) : -1);
  const virtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>({
    getScrollElement: () => list,
    count: 0,
    estimateSize: () => 462,
    initialOffset: untrack(() => initialOffset),
    overscan: 1,
  });

  $effect.pre(() => {
    const rows = blocks;
    const pinned = activeIndex;
    if (!list) return;
    untrack(() => $virtualizer.setOptions({
      paddingEnd: 100,
      count: rows.length,
      estimateSize: index => rows[index].rows.length * 77 + (rows[index].offset ? 0 : 52),
      getItemKey: index => rows[index].key,
      rangeExtractor: range => {
        const indices = defaultRangeExtractor(range);
        if (pinned >= 0 && !indices.includes(pinned)) indices.push(pinned);
        return indices;
      },
    }));
  });

  function measure(node: HTMLDivElement) {
    $virtualizer.measureElement(node);
    return { destroy: () => $virtualizer.measureElement(null) };
  }

  $effect(() => {
    if (selectedKey) list?.querySelector("[data-selected=true] [data-list-row]")?.scrollIntoView({ block: "nearest" });
  });
</script>

<div bind:this={list} class="h-full overflow-y-auto overscroll-contain [scrollbar-width:none]"
  onscroll={(event) => onScroll(event.currentTarget.scrollTop)}>
  <div class="relative mx-auto w-full max-w-[70rem]" style:height="{$virtualizer.getTotalSize()}px">
    {#each $virtualizer.getVirtualItems() as item (item.key)}
      {@const block = blocks[item.index]}
      {#if block}
        {@const group = block.group}
        <div class="absolute inset-x-0" style:top="{item.start}px" data-index={item.index} use:measure>
          {#if !block.offset}
            {@const unread = group.rows.filter(row => row.notification.readAt === null).map(hubRowKey)}
            <div class="group/day flex h-[52px] items-center justify-between gap-2 border-t border-border/60 {item.index === 0 ? 'border-transparent' : ''}">
              <button type="button" class="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 overflow-hidden px-1 text-workspace-chrome font-medium"
                aria-expanded={group.expanded} onclick={() => onToggle(group)}>
                <ChevronDown size={14} class="shrink-0 text-muted-foreground {group.expanded ? '' : '-rotate-90'}" />
                <span class="truncate">{group.label}</span>
                <span class="text-chrome-dense font-normal text-muted-foreground tabular-nums">{group.total}</span>
                {#if !group.expanded}
                  <span class="ml-auto truncate text-chrome-dense font-normal text-muted-foreground">
                    {#if group.unread}{group.unread} unread{/if}{#if group.needsYou}{group.unread ? ' · ' : ''}{group.needsYou} {group.needsYou === 1 ? 'needs' : 'need'} you{/if}
                  </span>
                {/if}
              </button>
              {#if onMarkRead && unread.length}
                <Button variant="ghost" size="sm" class="text-muted-foreground {item.index ? 'pointer-fine:opacity-0 group-hover/day:opacity-100 group-focus-within/day:opacity-100' : ''}" onclick={() => onMarkRead?.(unread)}><CheckCheck />Mark {unread.length} as read</Button>
              {/if}
            </div>
          {/if}
          {#if block.rows.length}
            <ol aria-label={group.label} start={block.offset + 1}>
              {#each block.rows as row (hubRowKey(row))}
                {@const key = hubRowKey(row)}
                <NotificationListRow {row} dateInsteadOfTime={group.label === "Older" || group.label === "Earlier this week" ? now : undefined}
                  expandedPreview={openKey === key ? expandedPreview : ""} appTile={appTile(row)} muted={isMuted(row)}
                  highlighted={selectedKey === key} expanded={openKey === key} {selection} onToggle={() => onSelect(key)}>
                  {#snippet quickActions()}{@render actions(row, key)}{/snippet}
                  {@render children(row, key)}
                </NotificationListRow>
              {/each}
            </ol>
          {/if}
          {#if group.expanded && block.offset + block.rows.length === group.rows.length && group.total > group.rows.length}
            <div class="py-2 pl-32 @max-[36rem]:pl-12">
              <Button variant="ghost" size="sm" disabled={loadingMore} onclick={() => onMore(group)}>
                <ChevronDown />Show {Math.min(25, group.total - group.rows.length)} more
              </Button>
            </div>
          {/if}
          {#if hasMore && item.index === blocks.length - 1}
            <div class="flex justify-center py-3"><Button variant="outline" size="sm" onclick={onLoadMore}>Load more</Button></div>
          {/if}
        </div>
      {/if}
    {/each}
  </div>
</div>
