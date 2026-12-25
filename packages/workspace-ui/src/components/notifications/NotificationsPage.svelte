<script lang="ts">
  import { ArrowUpRight, Check as DoneIcon, ChevronDown, Inbox as InboxIcon, Mail, MailOpen } from "@lucide/svelte";
  import { tick, untrack } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import type { NotificationGroup } from "@solus/contracts/notifications";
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
  import { isStackedPane } from "../../lib/pane-width";
  import ActionConfirm from "../ui/ActionConfirm.svelte";
  import { ListBulkAction, ListBulkBar, ListEmpty, ListFilterBar, ListFilterGroup, ListPage, ListSelection, ListSkeleton } from "../ui/list-page";
  import type { PaneSurfaceProps } from "../ui/lib/pane-surface";
  import NotificationDetail from "./NotificationDetail.svelte";
  import NotificationList from "./NotificationList.svelte";
  import { NotificationActionRuns } from "./lib/notification-action-runs.svelte";
  import { NotificationLiveState } from "./lib/notification-live";
  import { notificationAppTile } from "./lib/notification-app-tile";
  import { inboxPeriods, inboxTimeline, notificationContext, type NotificationGroupSpec, type InboxView, keyBeside, rowKeysInOrder } from "./lib/notification-list";
  import { notificationRoute } from "./lib/notification-route";
  import { sourceNotices } from "./lib/source-notices";

  let { paneId, surfaceVisible = true }: Partial<PaneSurfaceProps> = $props();

  const session = getWorkspaceContext();
  const shell = getClientShellContext();
  const settings = getSettingsContext();
  const live = new NotificationLiveState(session, getPullRequestsContext());
  const runs = new NotificationActionRuns();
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
  const inputQuery = $derived(query.trim().slice(0, 500));
  let typing = $state(false);
  let searchEl = $state<HTMLInputElement | null>(null);
  let kindGroups = $state<NotificationGroup[]>([]);
  let openKey = $state<string | null>(null);
  let markedKey = $state<string | null>(null);
  let composing = $state<{ rowKey: string; actionId: string } | null>(null);
  let confirming = $state.raw<{ row: HubRow; action: NotificationAction; confirmation: ActionConfirmation } | null>(null);
  let confirmOpen = $state(false);
  const disclosure = new SvelteMap<string, boolean>();
  const limits = new SvelteMap<string, number>();
  const offsets = new Map<InboxView, number>();
  let loadingMore = $state(false);
  let pageWidth = $state(0);
  let viewMenuOpen = $state(false);
  let view = $state<InboxView>("inbox");
  let search = $state("");
  const listKey = $derived(JSON.stringify([view, search, store.sourceIds, kindGroups]));
  const PLACE_OPTIONS: { value: InboxView; label: string }[] = [
    { value: "inbox", label: "Inbox" },
    { value: "unread", label: "Unread" },
    { value: "needs_you", label: "Needs you" },
    { value: "done", label: "Done" },
  ];
  const viewLabel = $derived(PLACE_OPTIONS.find(option => option.value === view)?.label);
  const KIND_OPTIONS = INBOX_NOTIFICATION_GROUPS.map((value) => ({ value, label: NOTIFICATION_GROUP_COPY[value].label }));
  const sourceStates = $derived([...store.sources.values()]);
  const sourceOptions = $derived(sourceStates.map((state) => ({ value: state.source.sourceId, label: state.source.label })));
  const activeSources = $derived(sourceStates.filter(state => !store.sourceIds.length || store.sourceIds.includes(state.source.sourceId)));
  const searching = $derived(inputQuery !== search || activeSources.some(state => state.searching));
  const isFiltered = $derived(view === "unread" || view === "needs_you" || search !== "" || kindGroups.length > 0 || store.sourceIds.length > 0);
  let now = $state(Date.now());
  $effect(() => {
    if (!surfaceVisible) return;
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });

  const day = $derived(new Date(now).setHours(0, 0, 0, 0));
  const periods = $derived(inboxPeriods(day));
  $effect(() => {
    const value = inputQuery;
    if (value === untrack(() => search)) {
      typing = false;
      return;
    }
    typing = true;
    const timer = setTimeout(() => {
      resetList();
      search = value;
    }, value ? 180 : 0);
    // Give results a head start so pauses between keystrokes don't flash the empty state.
    const idle = setTimeout(() => typing = false, 450);
    return () => {
      clearTimeout(timer);
      clearTimeout(idle);
    };
  });
  $effect.pre(() => {
    if (!surfaceVisible) return;
    const place = view === "done" ? "done" : "inbox";
    const unreadOnly = view === "unread";
    const starts = periods.map(period => period.start);
    const kinds = kindsForGroups(kindGroups);
    const term = search;
    untrack(() => store.setTimeline({ place, unreadOnly, kinds, query: term, periods: starts }));
  });
  const matching = $derived((view === "done" ? store.entries("done")
    : view === "needs_you" ? store.entries("needs_you") : [...store.entries("needs_you"), ...store.entries("updates")])
    .filter(row => (view !== "unread" || row.notification.readAt === null || hubRowKey(row) === openKey)
      && matchesNotificationQuery(row.notification, search)));
  const timeline = $derived(inboxTimeline(matching, activeSources, view, periods, !!search, disclosure, limits));
  const groups = $derived(timeline.groups);
  const rowKeys = $derived(rowKeysInOrder(groups));
  const hasMore = $derived(activeSources.some(state => Object.values(state.pages).some(page => page.hasMore)));
  const viewCounts = $derived(view !== "done" && !searching && !store.isLoading && activeSources.every(state => state.pages.updates?.periods)
    ? timeline.totals : null);
  $effect(() => {
    const key = openKey;
    untrack(() => store.keepOpen(key));
    return () => store.keepOpen(null);
  });
  const notices = $derived(sourceNotices(sourceStates, store.conflicts));

  const openRow = $derived(openKey === null ? undefined : store.rows.get(openKey));
  const openPr = $derived.by(() => {
    if (!openRow) return null;
    const { subject } = shownEvent(openRow.notification);
    const serverId = serverIdOf(openRow);
    return subject.kind === "pull-request" && serverId ? live.livePr(subject.pr, serverId) : null;
  });
  const isDetailOpen = $derived(openRow !== undefined);
  const currentRow = $derived(openRow ?? (markedKey === null ? undefined : store.rows.get(markedKey)));

  $effect(() => {
    if (!surfaceVisible || store.isLoading) return;
    if (openKey !== null && !rowKeys.includes(openKey)) openKey = null;
    if (markedKey !== null && !rowKeys.includes(markedKey)) markedKey = null;
  });
  $effect(() => {
    if (searchEl) untrack(() => { if (hasFocus && !isDetailOpen) searchEl?.focus(); });
  });

  const canReview = $derived(currentRow !== undefined && shownEvent(currentRow.notification).subject.kind === "pull-request");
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

  useScope("list-filters", { exclusive: true, active: () => viewMenuOpen });
  useScope("notifications", { active: () => hasFocus });
  useKeybinding("notifications.clear-selection", () => selection.clear(), { enabled: () => hasFocus && selection.active });
  useKeybinding("notifications.open", () => { if (currentRow) openTarget(currentRow); }, { enabled: () => hasFocus && currentRow !== undefined });
  useKeybinding(
    "notifications.primary-action",
    () => {
      if (!currentRow) return;
      if (canReview) openTarget(currentRow, "diff");
      else if (currentPrimary) startAction(currentRow, currentPrimary);
    },
    { enabled: () => hasFocus && currentRow !== undefined && (canReview || (currentPrimary !== null && canRun(currentRow))) },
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
    const row = store.rows.get(key);
    composing = row && shownEvent(row.notification).facts.kind === "mention" && actionsOf(row).some(action => action.id === "reply")
      ? { rowKey: key, actionId: "reply" } : null;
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
    searchEl?.focus({ preventScroll: true });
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

  function openTarget(row: HubRow, tab?: "diff"): void {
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
    shell.openResource(tab && route.kind === "pull-request" ? { ...route, tab } : route);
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
    if (wasOpen) closeDetail();
    if (await confirmed(row, store.setDone(key, done))) {
      if (done) toasts.undo("Notification marked done", () => { void confirmed(row, store.restore(row)); });
    } else if (wasOpen && !openKey) select(key);
  }

  async function markShownRead(unreadKeys: string[]) {
    const refused = await store.setReadMany(unreadKeys, true);
    if (refused) toasts.error("Could not mark every notification as read.");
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

  function onListKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.target instanceof HTMLTextAreaElement) return;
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

  function resetList() {
    offsets.clear();
    disclosure.clear();
    limits.clear();
    openKey = null;
    markedKey = null;
    selection.clear();
  }

  function setPlace(place: InboxView): void {
    if (view === place) return;
    openKey = null;
    markedKey = null;
    composing = null;
    selection.clear();
    view = place;
  }

  async function showMore(group: NotificationGroupSpec) {
    if (loadingMore) return;
    const key = listKey;
    const limit = Math.min(group.total, group.limit + 25);
    loadingMore = true;
    try {
      await store.loadPeriod(group.start, limit);
      if (key === listKey) limits.set(group.key, limit);
    } finally {
      loadingMore = false;
    }
  }

  function setKindGroups(next: NotificationGroup[]): void {
    resetList();
    kindGroups = next;
  }

  function clearMenuFilters(): void {
    store.sourceIds = [];
    setKindGroups([]);
  }

  function clearFilters(): void {
    query = "";
    clearMenuFilters();
    setPlace("inbox");
  }
</script>

{#snippet filterBar()}
  <ListFilterBar
    bind:query
    bind:searchEl
    compactText
    placeholder={isStackedPane(pageWidth) ? "Search…" : "Search notifications…"}
    activeCount={kindGroups.length + store.sourceIds.length}
    onClearFilters={clearMenuFilters}
  >
    {#snippet trailing()}
      <DropdownMenu.Root bind:open={viewMenuOpen}>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" class="bg-card px-2 font-normal shadow-[shadow:var(--elev-ring)] @max-[30rem]/pane:h-10"
              aria-label={`Notification view: ${viewLabel}`}>
              {viewLabel}<ChevronDown class="text-muted-foreground" />
            </Button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" sideOffset={6} class="w-48">
          <DropdownMenu.RadioGroup value={view} onValueChange={(value) => {
            const option = PLACE_OPTIONS.find(option => option.value === value);
            if (option) setPlace(option.value);
          }}>
            {#each PLACE_OPTIONS as option (option.value)}
              {@const count = option.value !== "done" ? viewCounts?.[option.value] : null}
              <DropdownMenu.RadioItem value={option.value}>
                <span class="flex-1">{option.label}</span>
                {#if count != null}<span class="mr-1 text-muted-foreground tabular-nums">{count}</span>{/if}
              </DropdownMenu.RadioItem>
            {/each}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/snippet}
    {#snippet filterContent()}
      <ListFilterGroup label="Kind" options={KIND_OPTIONS} selected={kindGroups} onChange={setKindGroups} multiple emptyLabel="All kinds" />
      {#if sourceOptions.length > 1}
        <ListFilterGroup label="Source" options={sourceOptions} selected={store.sourceIds} onChange={(next) => { resetList(); store.sourceIds = next; }} multiple emptyLabel="All sources" />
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
      class="relative flex min-h-0 min-w-0 w-full"
      onkeydown={onListKeydown}
    >
      <ListPage
        page="notifications"
        onRefresh={() => void store.refresh()}
        refreshing={store.isLoading}
        onClose={close}
        filters={filterBar}
        toolbarFilters
        contentOwnsScroll
      >
        {#if groups.length === 0 && (searching || typing)}
          {#if !typing}
            <div role="status" class="pt-20 text-center text-muted-foreground">Searching notifications…</div>
          {/if}
        {:else if store.isLoading && groups.length === 0}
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
              {#if hasMore}
                <button type="button" class={PAGE_SECONDARY_BTN} onclick={() => void store.loadMore()}>Load more</button>
              {/if}
            {/snippet}
          </ListEmpty>
        {:else}
          {#key listKey}
          {@const currentView = view}
          <NotificationList
            initialOffset={offsets.get(view) ?? 0}
            onScroll={(value) => offsets.set(currentView, value)}
            {now}
            onToggle={(group) => disclosure.set(group.key, !group.expanded)}
            onMore={showMore}
            {loadingMore}
            {groups}
            {openKey}
            selectedKey={openKey ?? markedKey}
            {selection}
            expandedPreview={openRow ? notificationContext(openRow, sourceLabel(openRow), isMuted(openRow), openPr) : ""}
            appTile={(row) => notificationAppTile(row.notification.head.subject, serverIdOf(row))}
            {isMuted}
            onSelect={(key) => openKey === key ? closeDetail() : select(key)}
            onMarkRead={view !== "done" ? markShownRead : null}
            {hasMore}
            onLoadMore={() => void store.loadMore()}
          >
            {#snippet quickActions(row, key)}
              {@const unread = row.notification.readAt === null}
              {@const done = row.notification.doneAt !== null}
              {@const canChange = store.canChange(key)}
              {@const title = row.notification.title}
              {@const readLabel = unread ? "Mark as read" : "Mark as unread"}
              {@const doneLabel = done ? "Return to Inbox" : "Done"}
              <div class="pointer-events-none flex items-center gap-0.5 text-muted-foreground opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100">
                {#if shownEvent(row.notification).subject.kind === "pull-request"}
                  <Button variant="outline" size="xs" class="mr-1 @max-[36rem]/entry:hidden" aria-label={`Review: ${title}`} onclick={() => openTarget(row, "diff")}>Review</Button>
                {/if}
                <Button variant="ghost" size="icon-sm" class="@max-[36rem]/entry:hidden" title="Open" aria-label={`Open: ${title}`} onclick={() => openTarget(row)}><ArrowUpRight /></Button>
                <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-9" title={canChange ? readLabel : disabledReason(row)} aria-label={`${readLabel}: ${title}`} disabled={!canChange} onclick={() => void setRead(row, unread)}>
                  {#if unread}<MailOpen />{:else}<Mail />{/if}
                </Button>
                <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-9" title={canChange ? doneLabel : disabledReason(row)} aria-label={`${doneLabel}: ${title}`} disabled={!canChange} onclick={() => void setDone(row, !done)}>
                  {#if done}<InboxIcon />{:else}<DoneIcon />{/if}
                </Button>
              </div>
            {/snippet}
            {#snippet children(openRow, key)}
              <NotificationDetail
                row={openRow}
                pr={openPr}
                source={store.sources.get(openRow.sourceId)}
                history={store.events.get(key)}
                {now}
                canChange={store.canChange(key)}
                disabledReason={disabledReason(openRow)}
                actions={actionsOf(openRow)}
                runningId={runs.runningOn(key)}
                composingId={composing?.rowKey === key ? composing.actionId : null}
                failure={runs.failureOn(key)}
                canRun={canRun(openRow)}
                onOpen={(tab) => openTarget(openRow, tab)}
                onStartAction={(action) => startAction(openRow, action)}
                onSendAction={(action, text) => void runAction(openRow, action, text)}
                onCancelAction={cancelAction}
                onSetRead={(read) => void setRead(openRow, read)}
                onSetDone={(done) => void setDone(openRow, done)}
                isMuted={isMuted(openRow)}
                onToggleMute={() => toggleMute(openRow)}
                onRetryEvents={() => void store.loadEvents(key)}
              />
            {/snippet}
          </NotificationList>
          {/key}
        {/if}
      </ListPage>
      {#if selection.active}
        <ListBulkBar {selection}>
          {#if selection.size < rowKeys.length}
            <ListBulkAction onclick={() => selection.selectAllVisible()}>Select all</ListBulkAction>
          {/if}
          <ListBulkAction onclick={() => void applyToSelection((keys) => store.setReadMany(keys, true))}>
            <MailOpen size={14} class="shrink-0" />Read
          </ListBulkAction>
          <ListBulkAction onclick={() => void applyToSelection((keys) => store.setReadMany(keys, false))}>
            <Mail size={14} class="shrink-0" />Unread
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
