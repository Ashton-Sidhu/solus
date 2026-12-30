<script lang="ts">
  import { isSolusApiId } from "@solus/contracts/uplink";
  import { sessionSearchNavigation } from "@solus/client-core/session-search-navigation";
  import { onMount, tick, untrack } from "svelte";
  import { fly } from "svelte/transition";
  import VirtualList from "../../ui/list-page/VirtualList.svelte";
  import { ModalResizeHandles, ResizableModal } from "../../ui/modal-resize";
  import { Search as MagnifyingGlassIcon, X as CloseIcon } from "@lucide/svelte";
  import { localApi } from "@solus/client-core/local-api";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { Issue, IssueLink } from "@solus/contracts/task-types";
  import type { SessionMeta } from "@solus/contracts/types";
  import {
    getPullRequestsContext,
    getSessionSidebarStore,
    getWorkspaceContext,
    hosts,
    CHATS_GROUP_KEY,
    foldersStore,
    runtime,
    serversStore,
  } from "../../../contexts";
  import type { SidebarSessionChild } from "../../../contexts/workspace/session-sidebar.store.svelte";
  import { groupKeyFor } from "../../../contexts/projects/folders.store.svelte";
  import { blurActiveTextInputOnMobile, requestInputFocus } from "../../../lib/inputFocus";
  import { comboHint } from "../../../lib/keybindings/manifest";
  import { useKeybinding, useScope } from "../../../lib/keybindings/use-keybinding.svelte";
  import type { AttentionState, LiveMarkFacts } from "../../../lib/sessionUtils";
  import { toasts } from "../../../lib/toasts";
  import { automationProjectKey } from "../../automations/lib/automation-projects";
  import { getPopoverLayer } from "../../popoverLayer.svelte";
  import { portal } from "../../portal";
  import { prProjectTargets } from "../../prs/lib/pr-cross-project";
  import { Button } from "../../ui/button";
  import { Input } from "../../ui/input";
  import SessionSearchHistoryMenu from "../search-history/SessionSearchHistoryMenu.svelte";
  import { sessionSearchHistory } from "../search-history/lib/search-history.store.svelte";
  import { isImeKey } from "../../../lib/ime";
  import PickerKeyHints from "./PickerKeyHints.svelte";
  import PickerListSkeleton from "./PickerListSkeleton.svelte";
  import PickerPreviewColumn from "./PickerPreviewColumn.svelte";
  import SessionWorkspaceDialog from "../SessionWorkspaceDialog.svelte";
  import type { SessionWorkspaceTarget } from "../../../contexts/workspace/workspace-ui.store.svelte";
  import PickerRowMenus from "./PickerRowMenus.svelte";
  import PickerSearchOptions from "./PickerSearchOptions.svelte";
  import PickerTypeTabs from "./PickerTypeTabs.svelte";
  import UnifiedPickerRow from "./UnifiedPickerRow.svelte";
  import { ListProjectSwitcher } from "../../ui/list-page";
  import { resolvePickerScope, scopeForChoice } from "./lib/picker-scope";
  import { MIN_CONTENT_QUERY_LENGTH, PickerSearches } from "./lib/conversation-search.svelte";
  import { mergeSessionHomes, type SessionHomeHosts } from "../lib/session-home";
  import { sessionListStore } from "../../../contexts/workspace/session-list.store.svelte";
  import type { PickerSearchMode, PickerSort } from "./lib/picker-search";
  import type { PickerFilters } from "./lib/picker-filters";
  import { pickerEmptyMessage, pickerListLoading, type PickerEmptyState } from "./lib/picker-empty";
  import {
    adjacentResultType,
    GUEST_PICKER_RESULT_TYPES,
    listsRecords,
    listsSessions,
    PICKER_RESULT_LABELS,
    PICKER_RESULT_PLACEHOLDERS,
    PICKER_RESULT_TYPES,
    typeStepOf,
    type PickerResultType,
  } from "./lib/picker-result-types";
  import type { PickerAction, PickerRecord } from "./lib/picker-records";
  import { automationRecords, entryOpenLabel, hasActionBar, workRecords } from "./lib/picker-record-view";
  import { openPickerRecord } from "./lib/picker-record-actions";
  import { hasRowMenu, rowMenuFor, type PickerRowMenu } from "./lib/picker-row-menu";
  import type { PullRequestSearchProject } from "./lib/pull-request-search.svelte";
  import {
    buildPickerRows,
    pickerCountLabel,
    pickerRowHeight,
    selectedRowIndex,
    type PickerEntry,
    type PickerRow,
  } from "./lib/picker-rows";
  import { openPickerLinkedItem } from "./lib/picker-linked-actions";
  import { pickedEvent } from "./lib/picker-pick-stats";
  import { track } from "../../../lib/analytics";
  import type { Via } from "@solus/contracts/analytics-events";

  interface Props {
    open: boolean;
    onClose: () => void;
    inline?: boolean;
    initialQuery?: string;
  }

  let { open = $bindable(), onClose, initialQuery = "", inline = false }: Props = $props();

  const session = getWorkspaceContext();
  const sidebarStore = getSessionSidebarStore();
  const pullRequests = getPullRequestsContext();
  const layer = getPopoverLayer();
  const searches = new PickerSearches();
  let query = $state(untrack(() => initialQuery));
  let historyMenuOpen = $state(false);
  let selectedKey = $state<string | null>(null);
  let searchEl = $state<HTMLInputElement | null>(null);
  let pickerEl = $state<HTMLDivElement | null>(null);
  const resizable = new ResizableModal("session-picker");
  let listHeight = $state(0);
  let ready = $state(false);
  let scopeMenuOpen = $state(false);
  let searchOptionsOpen = $state(false);
  let moveTarget = $state<SessionWorkspaceTarget | null>(null);
  let rowMenu = $state<PickerRowMenu | null>(null);

  const isGuest = $derived(hosts.runOn?.me.isGuest ?? false);
  const resultTypes = $derived(isGuest ? GUEST_PICKER_RESULT_TYPES : PICKER_RESULT_TYPES);
  const resultType = $derived(session.ui.pickerResultType);
  const isQueried = $derived(!!query.trim());

  const tasks = $derived(
    session.issuesStore.tasks.toSorted(
      (a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id),
    ),
  );
  const sessionHomes: SessionHomeHosts = {
    isSolusApi: isSolusApiId,
    isConnected: (serverId) => !!serverId && serverConnections.readinessFor(serverId).readiness === "ready",
    newestHostOf: (sessionId, serverIds) => sessionListStore.hostTurnsFor(sessionId).listedHost(serverIds, null),
  };
  const conversationHits = $derived(
    mergeSessionHomes(
      searches.sessions.results.map((result) => ({
        sessionId: result.session.sessionId,
        serverId: result.session.serverId ?? null,
        result,
      })),
      sessionHomes,
    ).map((row) => row.result),
  );
  const recentSessionMetas = $derived(
    mergeSessionHomes(
      searches.everySession.sessions.map((meta) => ({ sessionId: meta.sessionId, serverId: meta.serverId ?? null, meta })),
      sessionHomes,
    ).map((row) => row.meta),
  );
  function sessionsFor(task: Issue): SidebarSessionChild[] {
    return sidebarStore.sessionsForPickableIssue(task).filter(
      (child) => !scopeProjectKey ||
        child.projectKey === scopeProjectKey ||
        (child.serverId && child.projectKey && groupKeyFor(child.serverId, child.projectKey) === scopeProjectKey),
    );
  }
  function rowAttention(row: PickerRow): AttentionState {
    if (row.kind === "session") return row.session.attention;
    if (row.kind === "conversation") return sidebarStore.sessionAttention(row.meta.serverId ?? null, row.meta.sessionId);
    return null;
  }
  function rowLive(row: PickerRow, attention: AttentionState): LiveMarkFacts {
    if (row.kind === "session") return sidebarStore.liveFactsOf(row.session, attention);
    if (row.kind === "conversation") return sidebarStore.liveFactsOf({ sessionId: row.meta.sessionId, serverId: row.meta.serverId ?? null }, attention);
    return {};
  }
  const currentProjectKey = $derived(sidebarStore.currentProjectKey);
  const scopeProjectKey = $derived(resolvePickerScope(session.ui.pickerScope, currentProjectKey));
  const projectOptions = $derived(sidebarStore.pickerProjectOptions);
  const scopeProject = $derived(
    projectOptions.find((option) => option.key === scopeProjectKey) ?? null,
  );

  const workRecordsInScope = $derived(
    isGuest || !listsRecords(resultType, "works")
      ? []
      : workRecords(
          session.worksStore.visibleWorks,
          {
            keyOf: (work) => {
              const serverId = session.worksStore.hostFor(work.id);
              return serverId && work.cwd ? foldersStore.projectKeyFor(serverId, work.cwd) : work.cwd;
            },
            optionsFor: (projectKeys) => session.projectOptionsFor(projectKeys),
          },
          {
            summaryOf: (workId) => session.worksStore.reviews.summaries.get(workId),
            awaitsMe: (workId) => !!session.worksStore.reviews.inboxItem(workId),
          },
          scopeProjectKey,
        ),
  );
  const automationRecordsInScope = $derived(
    isGuest || !listsRecords(resultType, "automations")
      ? []
      : automationRecords(
          session.automationsStore.visibleItems,
          (automation) =>
            automationProjectKey(
              automation.action.cwd,
              session.automationsStore.hostFor(automation.id),
              (serverId, path) => foldersStore.projectKeyFor(serverId, path),
            ),
          scopeProjectKey,
        ),
  );
  const projectRecords = $derived<PickerRecord[]>(
    isGuest || !listsRecords(resultType, "projects")
      ? []
      : projectOptions.map((project) => ({ type: "project", project })),
  );
  const pullRequestRecords = $derived.by((): PickerRecord[] => {
    const hostMatched = searches.pullRequests.answers(query);
    return searches.pullRequests.results.map((found) => ({ type: "pullRequest", found, hostMatched }));
  });
  const records = $derived([
    ...workRecordsInScope,
    ...pullRequestRecords,
    ...automationRecordsInScope,
    ...projectRecords,
  ]);
  function pullRequestProjects(): PullRequestSearchProject[] {
    if (isGuest) return [];
    const options = scopeProject ? [scopeProject] : scopeProjectKey ? [] : projectOptions;
    return prProjectTargets(options.filter((option) => !option.localOnly), {
      isOnlineCheckout: (serverId) => !isSolusApiId(serverId) && serversStore.readinessFor(serverId).readiness === "ready",
      apiFor: (serverId) => serverConnections.apiFor(serverId),
      ctxFor: (projectRoot) => session.ctxForDirectory(projectRoot),
    }).map((target) => ({
      serverId: target.serverId,
      projectRoot: target.projectRoot,
      label: target.label,
      query: (filter) => pullRequests.projects.get(target.api, target.serverId, target.ctx).query(filter),
    }));
  }
  const actions = $derived<PickerAction[]>(
    isGuest
      ? []
      : [
          {
            id: "new-session",
            label: "New session",
            hint: comboHint("global.new-session"),
            run: () => {
              session.drafts.openSessionDraft({ freshTask: true, via: "palette" });
              requestInputFocus();
            },
          },
        ],
  );

  const list = $derived(
    buildPickerRows({
      tasks, query, sessionsFor,
      resultType,
      sort: session.ui.pickerSort,
      conversations: conversationHits,
      conversationsRemaining: searches.sessions.remaining,
      recentSessions: recentSessionMetas,
      commentPassages: searches.comments.passages,
      records,
      actions,
      filters: session.ui.pickerFilters,
    }),
  );
  const selectedIndex = $derived(
    Math.max(0, list.entries.findIndex((entry) => entry.key === selectedKey)),
  );
  const selectedEntry = $derived<PickerEntry | null>(
    list.entries[Math.min(selectedIndex, list.entries.length - 1)] ?? null,
  );
  const rowSizes = $derived(list.rows.map(pickerRowHeight));
  let scrollTargetIndex = $state<number | undefined>(undefined);
  let scrollRequestId = 0;

  async function scrollSelectionIntoView(): Promise<void> {
    const requestId = ++scrollRequestId;
    await tick();
    if (requestId !== scrollRequestId) return;
    scrollTargetIndex = Math.max(selectedRowIndex(list.rows, selectedIndex), 0);
    await tick();
    if (requestId === scrollRequestId) scrollTargetIndex = undefined;
  }

  $effect(() => {
    void query;
    void session.ui.pickerResultType;
    selectedKey = null;
    if (open && untrack(() => ready)) void scrollSelectionIntoView();
  });

  function searchHosts(): void {
    searches.update({
      query,
      scope: scopeProjectKey,
      resultType: session.ui.pickerResultType,
      mode: session.ui.pickerSearchMode,
      filters: session.ui.pickerFilters,
      now: Date.now(),
      pullRequestProjects,
    });
  }

  function setQuery(value: string): void {
    query = value;
    searchHosts();
  }

  onMount(() => {
    blurActiveTextInputOnMobile();
    if (!runtime.shouldSuppressFocus) searchEl?.focus({ preventScroll: true });
    else pickerEl?.focus();
    session.ui.pickerResultType = "all";
    searchHosts();
    if (!isGuest) {
      session.worksStore.ensureListed();
      void session.automationsStore.loadAll();
    }
    void session.issuesStore.ensureLoaded();
    ready = true;
    return () => searches.reset();
  });

  async function returnToSearch() {
    moveTarget = null;
    await tick();
    if (runtime.shouldSuppressFocus) pickerEl?.focus();
    else searchEl?.focus({ preventScroll: true });
    void scrollSelectionIntoView();
  }

  function close(): void {
    rowMenu = null;
    scopeMenuOpen = false;
    searchOptionsOpen = false;
    open = false;
    onClose();
    requestAnimationFrame(() => blurActiveTextInputOnMobile());
  }

  useScope("task-picker", { active: () => open && !moveTarget });
  useKeybinding("task-picker.choose-project", () => { scopeMenuOpen = true; }, {
    enabled: () => open && projectOptions.length > 0,
  });
  useKeybinding("task-picker.search-options", () => { searchOptionsOpen = true; }, {
    enabled: () => open,
  });
  useKeybinding("task-picker.row-actions", openRowActions, {
    enabled: () => open && hasRowMenu(selectedEntry),
  });
  useKeybinding("task-picker.open-in-browser", () => openSelectedInBrowser(), {
    enabled: () => open && selectedPullRequestUrl !== null,
  });

  function chooseSort(sort: PickerSort): void {
    session.ui.pickerSort = sort;
    selectedKey = null;
    void scrollSelectionIntoView();
    searchEl?.focus();
  }

  function chooseSearchMode(mode: PickerSearchMode): void {
    session.ui.pickerSearchMode = mode;
    searchHosts();
    selectedKey = null;
    void scrollSelectionIntoView();
    searchEl?.focus();
  }

  function chooseFilters(filters: PickerFilters): void {
    session.ui.pickerFilters = filters;
    searchHosts();
    selectedKey = null;
    void scrollSelectionIntoView();
    searchEl?.focus();
  }

  function chooseProject(projectKey: string | null): void {
    session.ui.pickerScope = scopeForChoice(projectKey, currentProjectKey);
    searchHosts();
    scopeMenuOpen = false;
    selectedKey = null;
    void scrollSelectionIntoView();
    searchEl?.focus();
  }

  function chooseResultType(type: PickerResultType): void {
    session.ui.pickerResultType = type;
    searchHosts();
    searchEl?.focus();
  }

  function select(task: Issue): void {
    session.goToTask(task.id, "click");
    close();
  }

  function selectSession(child: SidebarSessionChild): void {
    close();
    void sidebarStore.selectChild(child);
  }

  function startDraft(task: Issue): void {
    close();
    void session.opening.openTaskSession(task);
  }

  function resumeConversation(meta: SessionMeta): void {
    close();
    if (meta.serverId) sidebarStore.acknowledgeSession(meta.serverId, meta.sessionId);
    session.opening.resumeSession(meta).catch((error) => {
      toasts.error("Couldn't resume session", {
        description: error instanceof Error ? error.message : String(error),
      });
    });
  }

  function selectIndex(entryIndex: number, shouldScroll = false): void {
    searches.sessions.lockOrder();
    const boundedIndex = Math.max(0, Math.min(entryIndex, list.entries.length - 1));
    const entry = list.entries[boundedIndex];
    selectedKey = entry?.key ?? null;
    if (shouldScroll) void scrollSelectionIntoView();
  }

  function openTaskPage(task: Issue): void {
    const taskId = task.id;
    close();
    session.goToTask(taskId);
  }

  function openOnProvider(task: Issue): void {
    if (!task.url) return;
    close();
    void localApi.openExternal(task.url);
  }

  function openLinkedItem(task: Issue, link: IssueLink): void {
    close();
    openPickerLinkedItem(session, task, link);
  }

  function openLinkedExternal(url: string): void {
    close();
    void localApi.openExternal(url);
  }

  const selectedPullRequestUrl = $derived(
    selectedEntry?.kind === "record" && selectedEntry.record.type === "pullRequest"
      ? selectedEntry.record.found.pullRequest.url
      : null,
  );
  function openSelectedInBrowser(): void {
    if (selectedPullRequestUrl) openLinkedExternal(selectedPullRequestUrl);
  }

  async function unlinkItem(link: IssueLink): Promise<void> {
    try {
      await session.issuesStore
        .get(link.issueId)
        .unlink(link.kind, link.targetKey, link.targetScope);
    } catch (error) {
      toasts.error("Couldn't unlink item", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  function openContextMenu(event: MouseEvent, entry: PickerEntry): void {
    event.preventDefault();
    event.stopPropagation();
    selectIndex(entry.entryIndex);
    rowMenu = rowMenuFor(entry, event.clientX, event.clientY);
  }

  function openRowActions(): void {
    const entry = selectedEntry;
    const rowEl = pickerEl?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
    if (!entry || !rowEl) return;
    const box = rowEl.getBoundingClientRect();
    rowMenu = rowMenuFor(entry, box.left + 24, box.bottom);
  }

  function hoverEntry(event: PointerEvent, entry: PickerEntry): void {
    if (event.pointerType === "touch") return;
    if (selectedIndex !== entry.entryIndex) selectIndex(entry.entryIndex);
  }

  function recordPick(entry: PickerEntry, via: Via): void {
    const event = pickedEvent({ list, entry, query, sort: session.ui.pickerSort, via, storage: localStorage, now: Date.now() });
    if (event) track("session_search_picked", event);
  }

  function activate(entry: PickerEntry, via: Via): void {
    recordPick(entry, via);
    if (entry.kind === "record") {
      close();
      openPickerRecord(session, entry.record, via);
      return;
    }
    if (entry.kind !== "task" && entry.reason?.field === "messages" && entry.hit?.target) {
      const serverId = entry.kind === "conversation" ? entry.meta.serverId : entry.session.serverId;
      const sessionId = entry.kind === "conversation" ? entry.meta.sessionId : entry.session.sessionId;
      if (serverId && sessionId) sessionSearchNavigation.request(serverId, sessionId, { target: entry.hit.target, query });
    }
    if (entry.kind === "conversation" || entry.kind === "session") sessionSearchHistory.remember(query);
    if (entry.kind === "conversation") resumeConversation(entry.meta);
    else if (entry.kind === "session") selectSession(entry.session);
    else select(entry.task);
  }

  function clickEntry(entry: PickerEntry): void {
    if (entry.kind === "task" && entry.sessions[0]) {
      recordPick(entry, "click");
      selectSession(entry.sessions[0]);
      return;
    }
    activate(entry, "click");
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (rowMenu || scopeMenuOpen || searchOptionsOpen || historyMenuOpen || isImeKey(event) ||
        (event.target instanceof HTMLElement && event.target.closest("[data-search-history]"))) return;
    if (event.target === searchEl && event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.code === "KeyH" &&
        listsSessions(resultType) && sessionSearchHistory.queries.length > 0) {
      event.preventDefault();
      historyMenuOpen = true;
      return;
    }
    handleNavigation(event);
  }

  function handleNavigation(event: KeyboardEvent): void {
    const typeStep = typeStepOf(event);
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "ArrowDown" || (event.key === "Tab" && !event.shiftKey)) {
      event.preventDefault();
      selectIndex(selectedIndex + 1, true);
    } else if (event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey)) {
      event.preventDefault();
      selectIndex(selectedIndex - 1, true);
    } else if (typeStep) {
      event.preventDefault();
      chooseResultType(adjacentResultType(resultTypes, resultType, typeStep));
    } else if (event.key === "Enter" && !event.altKey && !event.metaKey && !event.ctrlKey) {
      if (selectedEntry) {
        event.preventDefault();
        activate(selectedEntry, "keybinding");
      } else if (event.target === searchEl && listsSessions(resultType) && query.trim().length >= MIN_CONTENT_QUERY_LENGTH) {
        sessionSearchHistory.remember(query);
      }
    }
  }

  function handleScrimPointerDown(event: MouseEvent): void {
    if (event.target !== event.currentTarget) return;
    close();
  }

  const counts = $derived(pickerCountLabel(list, resultType, isQueried));
  const isSearchingHosts = $derived(
    isQueried && (searches.sessions.loading || (listsRecords(resultType, "pullRequests") && searches.pullRequests.loading)),
  );
  const isIndexingConversations = $derived(isQueried && !searches.sessions.loading && searches.sessions.indexing);

  const emptyState = $derived<PickerEmptyState>({
    type: resultType,
    query,
    scopeLabel: scopeProjectKey === CHATS_GROUP_KEY ? "Chats" : (scopeProject?.label ?? null),
    tasksLoading: session.issuesStore.loading,
    everySession: searches.everySession,
    sessionSearch: {
      loading: searches.sessions.loading,
      hasErrors: searches.sessions.errors.length > 0,
      indexing: searches.sessions.indexing,
    },
    worksLoading: session.worksStore.listLoading,
    automationsLoading: session.automationsStore.loading,
    pullRequests: {
      loading: searches.pullRequests.loading,
      error: searches.pullRequests.error,
      projectCount: resultType === "pullRequests" ? untrack(pullRequestProjects).length : 0,
    },
  });
  const isListLoading = $derived(list.entries.length === 0 && pickerListLoading(emptyState));
  const emptyMessage = $derived(pickerEmptyMessage(emptyState));
</script>

{#snippet pickerContent()}
  <div class="flex h-[3.3125rem] shrink-0 items-center gap-3 px-5">
    {#if projectOptions.length > 0}
      <div class="max-w-56 shrink-0">
        <ListProjectSwitcher
          projects={projectOptions}
          activeKey={scopeProjectKey ?? undefined}
          emptyLabel="All projects"
          onSelect={(option) => chooseProject(option.key)}
          onSelectAll={() => chooseProject(null)}
          onSelectChats={() => chooseProject(CHATS_GROUP_KEY)}
          footerNote="Switching keeps your search"
          bind:menuOpen={scopeMenuOpen}
        />
      </div>
      <span class="h-4 w-px shrink-0 bg-[var(--hairline-strong)]" aria-hidden="true"></span>
    {/if}
    <MagnifyingGlassIcon size={14} class="shrink-0 text-(--solus-text-tertiary) opacity-65" />
    <Input
      bind:ref={searchEl}
      bind:value={() => query, setQuery}
      type="text"
      placeholder={PICKER_RESULT_PLACEHOLDERS[resultType]}
      aria-label="Search"
      bare
      class="flex-1 caret-black placeholder:text-(--solus-text-tertiary) dark:caret-white"
    />
    {#if listsSessions(resultType)}
      <SessionSearchHistoryMenu input={searchEl} bind:open={historyMenuOpen} onRecall={setQuery} />
    {/if}
    <PickerSearchOptions
      sort={session.ui.pickerSort}
      mode={session.ui.pickerSearchMode}
      filters={session.ui.pickerFilters}
      onSort={chooseSort}
      onMode={chooseSearchMode}
      onFilters={chooseFilters}
      portalTarget={layer.el}
      bind:open={searchOptionsOpen}
    />
    {#if !inline}
      <Button variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground" aria-label="Close search" onclick={close}>
        <CloseIcon size={16} />
      </Button>
    {/if}
  </div>
  <div class="flex shrink-0 items-center border-b border-(--solus-menu-hairline) px-4 pb-2.5">
    <PickerTypeTabs types={resultTypes} value={resultType} onChange={chooseResultType} />
  </div>

  {#if ready}{@render pickerResults()}{/if}
{/snippet}

{#snippet pickerResults()}
  <div class="flex min-h-0 flex-1 overflow-hidden">
    <div
      class="flex w-1/2 shrink-0 flex-col overflow-hidden border-r border-(--solus-menu-hairline) px-2 pt-2"
    >
      <div class="min-h-0 flex-1 overflow-hidden" bind:clientHeight={listHeight} role="listbox" aria-label={PICKER_RESULT_LABELS[resultType]}>
        {#if isListLoading}
          <PickerListSkeleton label={isQueried ? "Searching" : `Loading ${PICKER_RESULT_LABELS[resultType].toLowerCase()}`} />
        {:else if list.entries.length === 0}
          <div class="flex h-full items-center justify-center px-5 text-center text-workspace-chrome text-muted-foreground">
            {emptyMessage}
          </div>
        {:else if listHeight > 0}
          <VirtualList
            items={list.rows}
            height={listHeight}
            itemSize={(index) => rowSizes[index]}
            keyOf={(row) => row.key}
            activeKey={scrollTargetIndex === undefined ? null : (list.rows[scrollTargetIndex]?.key ?? null)}
            showScrollbar
          >
            {#snippet children(row, _index, style)}
              <UnifiedPickerRow
                {row}
                {style}
                {selectedIndex}
                {query}
                attention={rowAttention(row)}
                live={rowLive(row, rowAttention(row))}
                onActivate={clickEntry}
                onHover={hoverEntry}
                onContextMenu={openContextMenu}
                onReachEnd={() => void searches.sessions.loadMore()}
              />
            {/snippet}
          </VirtualList>
        {/if}
      </div>
      <div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 px-2.5 pt-2 pb-3 text-micro text-muted-foreground">
        <PickerKeyHints
          hasRowActions={hasRowMenu(selectedEntry)}
          hasProjects={projectOptions.length > 0}
          openLabel={selectedEntry && !hasActionBar(selectedEntry) ? entryOpenLabel(selectedEntry) : ""}
          onOpenInBrowser={selectedPullRequestUrl ? openSelectedInBrowser : undefined}
        />
        {#if list.entries.length > 0}
          <span class="ml-auto shrink-0 whitespace-nowrap tabular-nums" aria-live="polite">
            {#if isSearchingHosts}
              Searching the hosts…
            {:else if isIndexingConversations}
              Indexing sessions… Some may be missing
            {:else}
              {counts}
            {/if}
          </span>
        {/if}
      </div>
    </div>

    <PickerPreviewColumn
      entry={selectedEntry}
      loading={isListLoading}
      {query}
      {sessionsFor}
      portalTarget={layer.el}
      onActivate={(entry) => activate(entry, "click")}
      onSelectSession={selectSession}
      onSelectTask={select}
      onStartDraft={startDraft}
      onOpenTaskPage={openTaskPage}
      onOpenSource={openOnProvider}
      onOpenLink={openLinkedItem}
      onOpenExternal={openLinkedExternal}
      onUnlink={(link) => void unlinkItem(link)}
    />
  </div>
{/snippet}

{#if open}
  <PickerRowMenus
    bind:menu={rowMenu}
    onMoveProject={(target) => (moveTarget = target)}
    {sessionsFor}
    portalTarget={layer.el}
    onOpenTask={openTaskPage}
    onOpenSource={openOnProvider}
  />
{/if}

{#if open && moveTarget}
  <SessionWorkspaceDialog target={moveTarget} onClose={returnToSearch} />
{:else if open && inline}
  <div bind:this={pickerEl} class="flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-transparent text-menu outline-none" role="dialog" aria-label="Search" tabindex="-1" onkeydown={handleKeyDown} transition:fly={{ y: 8, duration: 160 }}>
    {@render pickerContent()}
  </div>
{:else if open && layer.el}
  <div use:portal={layer.el} class="pointer-events-auto fixed inset-0 z-[200] flex items-center justify-center overflow-hidden overscroll-contain modal-backdrop" role="presentation" onmousedown={handleScrimPointerDown}>
    <div bind:this={pickerEl} style={resizable.style} class="relative flex h-[70%] w-[76%] max-w-full origin-top flex-col overflow-hidden overscroll-contain rounded-3xl text-menu bg-popover text-popover-foreground shadow-[var(--solus-popover-shadow),0_0_0_0.5px_var(--hairline-strong),inset_0_0.0625rem_0_rgba(255,255,255,0.14)] outline-none" role="dialog" aria-label="Search" tabindex="-1" onkeydown={handleKeyDown}>
      {@render pickerContent()}
      <ModalResizeHandles modal={resizable} label="Resize session picker" />
    </div>
  </div>
{/if}
