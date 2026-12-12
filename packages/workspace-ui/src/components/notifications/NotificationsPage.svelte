<script lang="ts">
  import { Check as DoneIcon, Circle as UnreadIcon, CircleCheck as ReadIcon, Inbox as InboxIcon } from "@lucide/svelte";
  import { tick, untrack } from "svelte";
  import { fly } from "svelte/transition";
  import type { NotificationGroup } from "@solus/contracts/notifications";
  import type { HubPlace } from "@solus/client-core/notifications/hub-client";
  import { hubRowKey, type HubRow } from "@solus/client-core/notifications/merge";
  import { kindsForGroups, matchesNotificationQuery, NOTIFICATION_GROUP_COPY, shownEvent } from "@solus/client-core/notifications/presentation";
  import { notificationActions, notificationTarget } from "@solus/client-core/notifications/subjects/index";
  import type { ActionConfirmation, NotificationAction } from "@solus/client-core/notifications/subjects/subject-module";
  import { INBOX_NOTIFICATION_GROUPS } from "@solus/contracts/notifications";
  import { getClientShellContext, getPullRequestsContext, getSettingsContext, getWorkspaceContext, notificationHubStore as store } from "../../contexts";
  import { appsStore } from "../../contexts/apps/apps.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { useKeybinding, useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { toasts } from "../../lib/toasts";
  import { PAGE_SECONDARY_BTN } from "../../lib/page-chrome";
  import ActionConfirm from "../ui/ActionConfirm.svelte";
  import { ListBulkAction, ListBulkBar, ListEmpty, ListFilterBar, ListFilterGroup, ListPage, ListSelection, ListSkeleton } from "../ui/list-page";
  import DetailPanelResizeHandle from "../ui/list-page/DetailPanelResizeHandle.svelte";
  import {
    canSplitDetailPanel,
    clampDetailPanelWidth,
    detailPanelWidth,
    readSavedDetailPanelWidth,
    saveDetailPanelWidth,
  } from "../ui/list-page/detail-panel-width";
  import type { PaneSurfaceProps } from "../ui/lib/pane-surface";
  import NotificationDetail from "./NotificationDetail.svelte";
  import NotificationList from "./NotificationList.svelte";
  import { NotificationActionRuns } from "./lib/notification-action-runs.svelte";
  import { NotificationLiveState } from "./lib/notification-live";
  import { notificationAppTile } from "./lib/notification-app-tile";
  import { filledGroups, keyBeside, rowKeysInOrder } from "./lib/notification-list";
  import { notificationRoute } from "./lib/notification-route";
  import { sourceNotices } from "./lib/source-notices";

  let { paneId, surfaceVisible = true }: Partial<PaneSurfaceProps> = $props();

  const session = getWorkspaceContext();
  const shell = getClientShellContext();
  const settings = getSettingsContext();
  const live = new NotificationLiveState(session, getPullRequestsContext());
  const runs = new NotificationActionRuns();
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const open = $derived(session.router.at("notifications"));
  const hasFocus = $derived(open && surfaceVisible && (paneId === undefined || session.router.focusedPaneId === paneId));

  $effect(() => {
    if (surfaceVisible) return untrack(() => store.showHistory());
  });

  const hasAppRows = $derived([...store.rows.values()].some((row) => row.notification.head.subject.kind === "app"));
  $effect(() => {
    if (surfaceVisible && hasAppRows) return untrack(() => appsStore.watch());
  });

  let query = $state("");
  let searchEl = $state<HTMLInputElement | null>(null);
  let kindGroups = $state<NotificationGroup[]>([]);
  let panelEl = $state<HTMLElement | null>(null);
  let openKey = $state<string | null>(null);
  let markedKey = $state<string | null>(null);
  let composing = $state<{ rowKey: string; actionId: string } | null>(null);
  let confirming = $state.raw<{ row: HubRow; action: NotificationAction; confirmation: ActionConfirmation } | null>(null);
  let confirmOpen = $state(false);
  let pageWidth = $state(0);
  let contentHeight = $state(0);
  let savedPanelWidth = $state(readSavedDetailPanelWidth("notifications"));

  const PLACE_OPTIONS: { value: HubPlace; label: string }[] = [
    { value: "inbox", label: "Inbox" },
    { value: "done", label: "Done" },
  ];
  const KIND_OPTIONS = INBOX_NOTIFICATION_GROUPS.map((value) => ({ value, label: NOTIFICATION_GROUP_COPY[value].label }));
  const sourceStates = $derived([...store.sources.values()]);
  const sourceOptions = $derived(sourceStates.map((state) => ({ value: state.source.sourceId, label: state.source.label })));
  const isFiltered = $derived(query.trim() !== "" || kindGroups.length > 0 || store.sourceIds.length > 0);
  const matching = (rows: HubRow[]) => rows.filter((row) => matchesNotificationQuery(row.notification, query));
  const groups = $derived(filledGroups(store.place === "done"
    ? [{ key: "done", label: "Done", rows: matching(store.entries("done")) }]
    : [
        { key: "needs_you", label: "Needs you", rows: matching(store.entries("needs_you")) },
        { key: "updates", label: "Updates", rows: matching(store.entries("updates")) },
      ]));
  const rowKeys = $derived(rowKeysInOrder(groups));
  const now = $derived.by(() => {
    void groups;
    return Date.now();
  });
  const notices = $derived(sourceNotices(sourceStates, store.conflicts));

  const openRow = $derived(openKey === null ? undefined : store.rows.get(openKey));
  const isDetailOpen = $derived(openRow !== undefined);
  const splitList = $derived(isDetailOpen && canSplitDetailPanel(pageWidth));
  const panelWidth = $derived(detailPanelWidth("notifications", savedPanelWidth, pageWidth));
  const maxPanelWidth = $derived(clampDetailPanelWidth(Number.POSITIVE_INFINITY, pageWidth));
  const currentRow = $derived(openRow ?? (markedKey === null ? undefined : store.rows.get(markedKey)));

  $effect(() => {
    if (openKey !== null && !openRow && surfaceVisible && !store.isLoading) openKey = null;
  });
  $effect(() => {
    if (openRow && openKey !== null) untrack(() => void store.loadEvents(hubRowKey(openRow)));
  });
  $effect(() => {
    if (searchEl) untrack(() => { if (hasFocus && !isDetailOpen) searchEl?.focus(); });
  });

  const currentPrimary = $derived(currentRow ? primaryActionOf(currentRow) : null);
  $effect(() => {
    const key = openKey;
    if (key === null) return;
    return untrack(() => {
      const row = store.rows.get(key);
      const serverId = row && serverIdOf(row);
      return row && serverId ? live.watch(row.notification.head.subject, serverId) : undefined;
    });
  });

  const selection = new ListSelection();
  $effect(() => {
    selection.setOrder(rowKeys);
    untrack(() => selection.retainVisible());
  });
  $effect(() => {
    if (!open) selection.clear();
  });

  useScope("notifications", { active: () => hasFocus });
  useKeybinding("notifications.clear-selection", () => selection.clear(), { enabled: () => hasFocus && selection.active });
  useKeybinding("notifications.open", () => { if (currentRow) openTarget(currentRow); }, { enabled: () => hasFocus && currentRow !== undefined });
  useKeybinding(
    "notifications.primary-action",
    () => { if (currentRow && currentPrimary) startAction(currentRow, currentPrimary); },
    { enabled: () => hasFocus && currentRow !== undefined && currentPrimary !== null && canRun(currentRow) },
  );
  useKeybinding("notifications.done", () => { if (currentRow) void setDone(currentRow, currentRow.notification.doneAt === null); }, { enabled: () => hasFocus && currentRow !== undefined });
  useKeybinding("notifications.unread", () => { if (currentRow) void setRead(currentRow, currentRow.notification.readAt === null); }, { enabled: () => hasFocus && currentRow !== undefined });

  useKeybinding("notifications.mute", () => { if (currentRow) toggleMute(currentRow); }, { enabled: () => hasFocus && currentRow !== undefined });

  const announced = new Set<string>();
  $effect(() => {
    if (!open || !surfaceVisible) {
      announced.clear();
      return;
    }
    for (const notice of notices) {
      if (announced.has(notice.key)) continue;
      announced.add(notice.key);
      const options = { description: notice.description, id: `notification-source:${notice.key}` };
      untrack(() => toasts.info(notice.message, options));
    }
  });

  function sourceLabel(row: HubRow): string {
    return store.sources.get(row.sourceId)?.source.label ?? "";
  }

  function disabledReason(row: HubRow): string {
    const state = store.sources.get(row.sourceId);
    return state?.status === "ready" ? "Waiting for the answer…" : `${state?.source.label ?? "This source"} is unreachable`;
  }

  function serverIdOf(row: HubRow): string | undefined {
    return store.sources.get(row.sourceId)?.source.serverId;
  }

  function actionsOf(row: HubRow): NotificationAction[] {
    const serverId = serverIdOf(row);
    return serverId ? notificationActions(row.notification, live.read(row.notification.head.subject, serverId)) : [];
  }

  function primaryActionOf(row: HubRow): NotificationAction | null {
    return actionsOf(row).find((action) => action.primary) ?? null;
  }

  function canRun(row: HubRow): boolean {
    return store.sources.get(row.sourceId)?.status === "ready" && runs.runningOn(hubRowKey(row)) === null;
  }

  function isMuted(row: HubRow): boolean {
    return settings.notifications.muted.includes(row.notification.subjectKey);
  }

  function toggleMute(row: HubRow): void {
    settings.setNotificationMuted(row.notification.subjectKey, !isMuted(row));
    void restoreFocus();
  }

  function markRead(key: string): void {
    if (store.rows.get(key)?.notification.readAt === null && store.canChange(key)) void store.setRead(key, true);
  }

  function select(key: string): void {
    markedKey = key;
    if (openKey === key) return;
    openKey = key;
    runs.forgetFailure(key);
    markRead(key);
  }

  function startAction(row: HubRow, action: NotificationAction): void {
    const rowKey = hubRowKey(row);
    if (action.input) {
      select(rowKey);
      composing = { rowKey, actionId: action.id };
    } else if (action.confirm) {
      confirming = { row, action, confirmation: action.confirm };
      confirmOpen = true;
    } else {
      void runAction(row, action, "");
    }
  }

  async function runAction(row: HubRow, action: NotificationAction, text: string): Promise<void> {
    const rowKey = hubRowKey(row);
    const failure = await runs.run(row, action, text);
    const isComposing = composing?.rowKey === rowKey && composing.actionId === action.id;
    if (failure === null && isComposing) composing = null;
    if (failure !== null && openKey !== rowKey) toasts.error(`${action.label} did not work`, { description: failure });
    if (hasFocus && (failure === null || !isComposing)) void restoreFocus();
  }

  function cancelAction(): void {
    composing = null;
    void restoreFocus();
  }

  async function restoreFocus(): Promise<void> {
    await tick();
    if (isDetailOpen && !splitList) panelEl?.focus();
    else searchEl?.focus();
  }

  function closeDetail(): void {
    openKey = null;
    composing = null;
    void restoreFocus();
  }

  function close(): void {
    session.router.close("notifications");
    requestInputFocus();
  }

  function openTarget(row: HubRow): void {
    const { title } = row.notification;
    const key = hubRowKey(row);
    const target = notificationTarget(shownEvent(row.notification));
    const serverId = serverIdOf(row);
    const route = target && serverId ? notificationRoute(target, title, serverId) : null;
    if (!route || !shell.canOpenResource(route.kind)) {
      toasts.error("This window cannot open that item.");
      return;
    }
    markedKey = key;
    openKey = null;
    shell.openResource(route);
    markRead(key);
  }

  async function confirmed(row: HubRow, change: Promise<boolean>): Promise<boolean> {
    if (await change) return true;
    toasts.error(`${sourceLabel(row) || "The source"} did not confirm the change. Showing its current state.`);
    return false;
  }

  async function setRead(row: HubRow, read: boolean): Promise<void> {
    const key = hubRowKey(row);
    if (store.canChange(key)) await confirmed(row, store.setRead(key, read));
  }

  async function setDone(row: HubRow, done: boolean): Promise<void> {
    const key = hubRowKey(row);
    if (!store.canChange(key)) return;
    const nextKey = keyBeside(rowKeys, key, 1) ?? keyBeside(rowKeys, key, -1);
    const wasOpen = openKey === key;
    if (markedKey === key) markedKey = nextKey;
    if (wasOpen && nextKey !== null) select(nextKey);
    else if (wasOpen) openKey = null;
    void restoreFocus();
    if (await confirmed(row, store.setDone(key, done))) return;
    if (wasOpen && openKey === nextKey) select(key);
  }

  async function applyToSelection(change: (rowKeys: string[]) => Promise<number>): Promise<void> {
    const selected = rowKeys.filter((key) => selection.has(key));
    selection.clear();
    const refused = await change(selected);
    if (refused === 0) return;
    toasts.error(`${refused} of ${selected.length} notifications did not change. Showing their current state.`);
  }

  function step(offset: 1 | -1): void {
    const key = keyBeside(rowKeys, openKey ?? markedKey, offset);
    if (key === null) return;
    if (openKey === null) markedKey = key;
    else select(key);
  }

  function stepperFor(offset: 1 | -1): (() => void) | null {
    return keyBeside(rowKeys, openKey, offset) === null ? null : () => step(offset);
  }

  function onListKeydown(event: KeyboardEvent): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      step(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter" && event.target === searchEl && !event.altKey) {
      const key = markedKey !== null && rowKeys.includes(markedKey) ? markedKey : rowKeys[0];
      if (!key) return;
      event.preventDefault();
      select(key);
    } else if (event.key === "Escape") {
      closeOnEscape(event);
    }
  }

  function closeOnEscape(event: KeyboardEvent): void {
    if (event.key !== "Escape" || event.defaultPrevented || !isDetailOpen) return;
    event.preventDefault();
    event.stopPropagation();
    closeDetail();
  }

  function setPlace(place: HubPlace): void {
    openKey = null;
    markedKey = null;
    store.setPlace(place);
  }

  function setKindGroups(next: NotificationGroup[]): void {
    kindGroups = next;
    store.setKinds(kindsForGroups(next));
  }

  function clearFilters(): void {
    query = "";
    store.sourceIds = [];
    setKindGroups([]);
  }
</script>

{#snippet filterBar()}
  <ListFilterBar
    bind:query
    bind:searchEl
    compactText
    placeholder="Search loaded notifications…"
    activeCount={kindGroups.length + store.sourceIds.length}
    onClearFilters={clearFilters}
  >
    {#snippet filterContent()}
      <ListFilterGroup label="Show" options={PLACE_OPTIONS} selected={[store.place]} onChange={(next) => setPlace(next[0] ?? "inbox")} />
      <ListFilterGroup label="Kind" options={KIND_OPTIONS} selected={kindGroups} onChange={setKindGroups} multiple emptyLabel="All kinds" />
      {#if sourceOptions.length > 1}
        <ListFilterGroup label="Source" options={sourceOptions} selected={store.sourceIds} onChange={(next) => (store.sourceIds = next)} multiple emptyLabel="All sources" />
      {/if}
    {/snippet}
  </ListFilterBar>
{/snippet}

{#if open}
  <div
    class="@container relative flex min-h-0 flex-1 overflow-hidden bg-background text-chrome-dense"
    bind:clientWidth={pageWidth}
    role="region"
    aria-label="Notifications"
  >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="relative flex min-h-0 min-w-0 shrink-0 {splitList ? '' : 'w-full'}"
      style={splitList ? `width: ${pageWidth - panelWidth}px` : undefined}
      inert={isDetailOpen && !splitList}
      onkeydown={onListKeydown}
    >
      <ListPage
        page="notifications"
        onRefresh={() => void store.refresh()}
        refreshing={store.isLoading}
        onClose={close}
        toolbarFilters
        filters={filterBar}
        contentOwnsScroll
        bind:contentHeight
      >
        {#if store.isLoading && groups.length === 0}
          <ListSkeleton plan={[[60, 40, 52, 34]]} identWidth={120} />
        {:else if groups.length === 0}
          <ListEmpty title={isFiltered ? "No notifications match." : store.place === "done" ? "Nothing is done." : "No notifications yet."}>
            {#if isFiltered}
              Try a different search or filter.
            {:else if store.place === "done"}
              Notifications that you mark as Done appear here.
            {:else}
              Review requests, assignments, mentions, and pull request news appear here.
            {/if}
            {#snippet actions()}
              {#if isFiltered}
                <button type="button" class={PAGE_SECONDARY_BTN} onclick={clearFilters}>Clear filters</button>
              {/if}
              {#if store.hasMore}
                <button type="button" class={PAGE_SECONDARY_BTN} onclick={() => void store.loadMore()}>Load more</button>
              {/if}
            {/snippet}
          </ListEmpty>
        {:else}
          <NotificationList
            {groups}
            height={contentHeight}
            selectedKey={openKey ?? markedKey}
            {selection}
            {now}
            {sourceLabel}
            appTile={(row) => notificationAppTile(row.notification.head.subject, store.sources.get(row.sourceId)?.source.serverId)}
            {isMuted}
            canChange={(key) => store.canChange(key)}
            {disabledReason}
            primaryAction={primaryActionOf}
            runningId={(key) => runs.runningOn(key)}
            {canRun}
            onSelect={select}
            onOpen={openTarget}
            onStartAction={startAction}
            onSetRead={(row, read) => void setRead(row, read)}
            onSetDone={(row, done) => void setDone(row, done)}
            onLoadMore={store.hasMore ? () => void store.loadMore() : null}
          />
        {/if}
      </ListPage>
      {#if selection.active}
        <ListBulkBar {selection}>
          {#if selection.size < rowKeys.length}
            <ListBulkAction onclick={() => selection.selectAllVisible()}>Select all</ListBulkAction>
          {/if}
          <ListBulkAction onclick={() => void applyToSelection((keys) => store.setReadMany(keys, true))}>
            <ReadIcon size={14} class="shrink-0" />Read
          </ListBulkAction>
          <ListBulkAction onclick={() => void applyToSelection((keys) => store.setReadMany(keys, false))}>
            <UnreadIcon size={14} class="shrink-0" />Unread
          </ListBulkAction>
          {#if store.place === "done"}
            <ListBulkAction onclick={() => void applyToSelection((keys) => store.setDoneMany(keys, false))}>
              <InboxIcon size={14} class="shrink-0" />Return to Inbox
            </ListBulkAction>
          {:else}
            <ListBulkAction onclick={() => void applyToSelection((keys) => store.setDoneMany(keys, true))}>
              <DoneIcon size={14} class="shrink-0" />Done
            </ListBulkAction>
          {/if}
        </ListBulkBar>
      {/if}
    </div>

    {#if openRow}
      {@const key = hubRowKey(openRow)}
      <div
        bind:this={panelEl}
        {@attach (page) => untrack(() => { if (!splitList && !page.contains(page.ownerDocument.activeElement)) page.focus(); })}
        tabindex="-1"
        role="presentation"
        class="absolute flex flex-col bg-background outline-none {splitList
          ? 'inset-y-0 right-0 z-10 min-w-0 shadow-[-1px_0_0_var(--hairline-strong)]'
          : 'inset-0 z-50'}"
        style={splitList ? `width: ${panelWidth}px` : undefined}
        onkeydown={closeOnEscape}
        transition:fly={{ x: 14, duration: reduceMotion ? 0 : 200 }}
      >
        {#if splitList}
          <DetailPanelResizeHandle
            width={panelWidth}
            maxWidth={maxPanelWidth}
            label="Resize notification panel"
            onResize={(width) => (savedPanelWidth = clampDetailPanelWidth(width, pageWidth))}
            onCommit={(width) => saveDetailPanelWidth("notifications", clampDetailPanelWidth(width, pageWidth))}
          />
        {/if}
        {#key key}
          <NotificationDetail
            row={openRow}
            source={store.sources.get(openRow.sourceId)}
            history={store.events.get(key)}
            {now}
            canChange={store.canChange(key)}
            disabledReason={disabledReason(openRow)}
            onPrevious={stepperFor(-1)}
            onNext={stepperFor(1)}
            onClose={closeDetail}
            actions={actionsOf(openRow)}
            runningId={runs.runningOn(key)}
            composingId={composing?.rowKey === key ? composing.actionId : null}
            failure={runs.failureOn(key)}
            canRun={canRun(openRow)}
            onOpen={() => openTarget(openRow)}
            onStartAction={(action) => startAction(openRow, action)}
            onSendAction={(action, text) => void runAction(openRow, action, text)}
            onCancelAction={cancelAction}
            onSetRead={(read) => void setRead(openRow, read)}
            onSetDone={(done) => void setDone(openRow, done)}
            isMuted={isMuted(openRow)}
            onToggleMute={() => toggleMute(openRow)}
            onRetryEvents={() => void store.loadEvents(key)}
          />
        {/key}
      </div>
    {/if}
    {#if confirming}
      {@const { row, action, confirmation } = confirming}
      <ActionConfirm
        bind:open={confirmOpen}
        {...confirmation}
        onConfirm={() => void runAction(row, action, "")}
        onClosed={() => void restoreFocus()}
      />
    {/if}
  </div>
{/if}
