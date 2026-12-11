<script lang="ts">
  import { SvelteSet } from "svelte/reactivity";
  import { hubRowKey, type HubRow } from "@solus/client-core/notifications/merge";
  import type { NotificationAction } from "@solus/client-core/notifications/subjects/subject-module";
  import { PAGE_SECONDARY_BTN } from "../../lib/page-chrome";
  import { ListGroup, VirtualList, LIST_GROUP_HEADER_HEIGHT, virtualGroupItems, type ListSelection } from "../ui/list-page";
  import NotificationListRow from "./NotificationListRow.svelte";
  import type { NotificationAppTile } from "./lib/notification-app-tile";
  import { NOTIFICATION_ROW_HEIGHT, notificationRowText, type NotificationGroupSpec } from "./lib/notification-list";

  interface Props {
    groups: NotificationGroupSpec[];
    height: number;
    selectedKey: string | null;
    selection: ListSelection;
    now: number;
    sourceLabel: (row: HubRow) => string;
    appTile: (row: HubRow) => NotificationAppTile | null;
    isMuted: (row: HubRow) => boolean;
    canChange: (rowKey: string) => boolean;
    disabledReason: (row: HubRow) => string;
    primaryAction: (row: HubRow) => NotificationAction | null;
    runningId: (rowKey: string) => string | null;
    canRun: (row: HubRow) => boolean;
    onSelect: (rowKey: string) => void;
    onOpen: (row: HubRow) => void;
    onStartAction: (row: HubRow, action: NotificationAction) => void;
    onSetRead: (row: HubRow, read: boolean) => void;
    onSetDone: (row: HubRow, done: boolean) => void;
    onLoadMore: (() => void) | null;
  }
  let {
    groups, height, selectedKey, selection, now, sourceLabel, appTile, isMuted, canChange, disabledReason, primaryAction, runningId, canRun,
    onSelect, onOpen, onStartAction, onSetRead, onSetDone, onLoadMore,
  }: Props = $props();

  const collapsedGroups = new SvelteSet<string>();
  const items = $derived(virtualGroupItems<NotificationGroupSpec, HubRow>(groups, hubRowKey, (group) => !collapsedGroups.has(group.key)));
  const activeKey = $derived(items.find((item) => item.kind === "row" && hubRowKey(item.row) === selectedKey)?.key ?? null);

  function toggleGroup(key: string) {
    if (!collapsedGroups.delete(key)) collapsedGroups.add(key);
  }
</script>

{#snippet footer()}
  {#if onLoadMore}
    <div class="flex justify-center py-3">
      <button type="button" class={PAGE_SECONDARY_BTN} onclick={onLoadMore}>Load more</button>
    </div>
  {/if}
  {#if selection.active}<div class="h-28 shrink-0" aria-hidden="true"></div>{/if}
{/snippet}

<VirtualList
  {items}
  {height}
  itemSize={(index) => (items[index].kind === "header" ? LIST_GROUP_HEADER_HEIGHT : NOTIFICATION_ROW_HEIGHT)}
  keyOf={(item) => item.key}
  {activeKey}
  {footer}
>
  {#snippet children(item, _index, style)}
    <div {style}>
      {#if item.kind === "header"}
        <ListGroup
          label={item.group.label}
          count={item.group.rows.length}
          open={!collapsedGroups.has(item.group.key)}
          onToggle={() => toggleGroup(item.group.key)}
        >
          {#snippet children()}{/snippet}
        </ListGroup>
      {:else}
        {@const key = hubRowKey(item.row)}
        {@const primary = primaryAction(item.row)}
        <NotificationListRow
          id={key}
          row={notificationRowText(item.row, sourceLabel(item.row), now)}
          appTile={appTile(item.row)}
          selected={key === selectedKey}
          isMuted={isMuted(item.row)}
          {selection}
          canChange={canChange(key)}
          disabledReason={disabledReason(item.row)}
          primaryLabel={primary?.label ?? null}
          isRunning={runningId(key) !== null}
          canRun={canRun(item.row)}
          onSelect={() => onSelect(key)}
          onStartPrimary={() => { if (primary) onStartAction(item.row, primary); }}
          onOpen={() => onOpen(item.row)}
          onSetRead={(read) => onSetRead(item.row, read)}
          onSetDone={(done) => onSetDone(item.row, done)}
        />
      {/if}
    </div>
  {/snippet}
</VirtualList>
