<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { comboHint } from "../../lib/keybindings/manifest";
  import {
    Plus as PlusIcon,
    Search as MagnifyingGlassIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import type { PinnedSession, SessionReference } from "@solus/contracts/types";
  import {
    CHATS_GROUP_KEY,
    getSettingsContext,
    getWorkspaceContext,
    getSessionSidebarStore,
    hosts,
    runtime,
  } from "../../contexts";
  import { scopedNewCheckout } from "./lib/scoped-new";
  import { groupKeyFor } from "../../contexts/projects/folders.store.svelte";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import { projectHome, runHost } from "../../contexts/workspace/run-location";
  import { openChatDraft } from "../../contexts/workspace/new-chat";
  import { toasts } from "../../lib/toasts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import {
    completedRowsWithinRetention,
    SIDEBAR_COMPLETED_RETENTION_CHECK_MS,
  } from "../../lib/completed-row-retention";
  import { listedSessionTarget } from "../../contexts/workspace/session-loader";
  import SidePanel from "../layout/SidePanel.svelte";
  import HistoryNavButtons from "../layout/HistoryNavButtons.svelte";
  import {
    SIDEBAR_MAX_WIDTH,
    SIDEBAR_MIN_WIDTH,
  } from "../layout/lib/workspace-body";
  import SessionContextMenu from "./SessionContextMenu.svelte";
  import SidebarActionBar from "./SidebarActionBar.svelte";
  import SidebarRow from "./SidebarRow.svelte";
  import { sidebarRowHeightHint, sidebarRowLayoutOf } from "./lib/sidebar-row-layout";
  import { sidebarRowActionsOf } from "./lib/sidebar-row-hover";
  import { runSidebarRowCommand } from "./lib/sidebar-row-commands";
  import PinnedSessionRow from "./PinnedSessionRow.svelte";
  import SessionStatusView from "./SessionStatusView.svelte";
  import SessionProjectView from "./SessionProjectView.svelte";
  import type { SidebarListShared } from "./SidebarList.svelte";
  import SidebarBrand from "./SidebarBrand.svelte";
  import SidebarPlaces from "./SidebarPlaces.svelte";
  import SidebarSky from "./SidebarSky.svelte";
  import HostLoadNotices from "./HostLoadNotices.svelte";
  import { SKY_HEADER_DROP_REM } from "./lib/sidebar-sky";
  import SnoozeTaskMenu from "./SnoozeTaskMenu.svelte";
  import type { SnoozeAnchor } from "./lib/snooze";
  import { applySessionSnooze, completeSidebarSession, tabSessionLifecycleActions } from "./lib/session-actions";
  import type { DraftRow as DraftRowModel } from "./lib/draft-list";
  import { prOpenTarget } from "./lib/pr-open-target";
  import type { SidebarSessionChild } from "../../contexts/workspace/session-sidebar.store.svelte";
  import { nextTaskAfterLeaving } from "../../contexts/workspace/session-sidebar-selection";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { issuesOfTab, unlinkTabFromIssue } from "../../contexts/workspace/session-task-link";
  import type { Issue } from "@solus/contracts/task-types";
  import { sessionPullRequestsStore } from "../../contexts/prs/session-pull-requests.store.svelte";
  import { sharesStore } from "../../contexts/sharing/shares.store.svelte";
  import { sessionListStore } from "../../contexts/workspace/session-list.store.svelte";
  import { writeSessionDrag } from "../../lib/session-drag";
  import { SidebarRowReorder } from "./lib/sidebar-row-reorder.svelte";
  import { moveSidebarRow } from "./lib/sidebar-row-move";
  import {
    referencesForRows,
    type SessionReferenceSources,
  } from "./lib/session-reference";
  import { shareToast } from "../../contexts/workspace/shared-sessions";
  import { noticeUnopenableSession } from "../../contexts/sharing/unopenable-session";
  import { memberByKey } from "../users/lib/organization-people";
  import {
    filterSidebarSessions,
    prChipForChoices,
    type PrChoice,
    type SidebarSession,
  } from "./lib/sidebar-rows";
  import {
    filterPinnedEntries,
    type SidebarListInput,
    type SidebarSection,
  } from "./lib/sidebar-list-items";
  import { useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import { isDarkSkyScene, type SkyScene } from "../../lib/sky-scene";

  interface Props {
    open?: boolean;
    managedWidth?: boolean;
    staysAsColumn?: boolean;
    onSessionSelect?: () => void;
    skyScene: SkyScene | null;
  }
  let {
    open = true,
    managedWidth = false,
    staysAsColumn = false,
    onSessionSelect,
    skyScene,
  }: Props = $props();

  const session = getWorkspaceContext();
  const isGuest = $derived(hosts.runOn?.me.isGuest ?? false);
  const theme = getSettingsContext();
  const sidebarStore = getSessionSidebarStore();
  const automationWatches = new Map<string, () => void>();
  $effect(() => {
    const hostIds = new Set<string>();
    if (open && !isGuest) {
      for (const row of sidebarStore.catalogRows) {
        if (row.automationId && row.serverId) hostIds.add(row.serverId);
      }
      for (const pin of sidebarStore.pinnedSessions) {
        if (pin.serverId && sessionListStore.listed(pin.sessionId)?.automationId) hostIds.add(pin.serverId);
      }
    }
    untrack(() => {
      for (const [hostId, stop] of automationWatches) {
        if (hostIds.has(hostId)) continue;
        stop();
        automationWatches.delete(hostId);
      }
      for (const hostId of hostIds) {
        if (!automationWatches.has(hostId)) automationWatches.set(hostId, session.automationsStore.watchHost(hostId));
      }
    });
  });
  onDestroy(() => automationWatches.forEach((stop) => stop()));
  const isOnDarkSky = $derived(skyScene !== null && isDarkSkyScene(skyScene));
  const canStartSession = $derived(hosts.runOn?.me.may("host.sessions.start") ?? true);

  const scopedCheckout = $derived.by(() => {
    const scope = sidebarStore.scopedProject;
    if (!scope) return undefined;
    const run = session.runFor(session.focusedSourceId ?? session.activeTabId);
    const home = projectHome(run);
    const viewedHostId = home && groupKeyFor(home.serverId, home.path) === scope.key ? runHost(run) : undefined;
    return scopedNewCheckout(
      scope,
      session.logicalProjects.find(({ key }) => key === scope.key)?.checkouts ?? [],
      viewedHostId,
      (serverId) => serversStore.readinessFor(serverId).readiness === "ready" && hosts.get(serverId).me.may("host.sessions.start"),
    );
  });

  let scrollEl: HTMLDivElement | undefined = $state();
  let sessionContextMenu = $state<
    | {
        kind: "tab";
        tabId: string | null;
        x: number;
        y: number;
      }
    | { kind: "pinned"; pin: PinnedSession; x: number; y: number }
    | {
        kind: "listed";
        sessionId: string;
        serverId: string | null;
        row: SidebarSession | null;
        x: number;
        y: number;
      }
    | null
  >(null);
  let renamingTabId = $state<string | null>(null);

  function startRename(tabId: string | null | undefined): void {
    const tabSession = tabId ? session.sessionFor(tabId) : null;
    if (tabSession && !canDriveSession(session.serverIdFor(tabId!), tabSession.id)) return;
    renamingTabId = tabId ?? null;
  }

  function cancelRename(): void {
    renamingTabId = null;
    requestInputFocus();
  }
  let sharedSectionOpen = $state(true);
  let workingSectionOpen = $state(false);
  let cloudSectionChoice = $state<boolean | null>(null);
  const cloudSectionOpen = $derived(
    cloudSectionChoice ?? !serversStore.executionServers.some((server) => server.readiness === "ready"),
  );
  let snoozedShelfOpen = $state(false);
  let completedShelfOpen = $state(false);

  function toggleSection(section: SidebarSection) {
    if (section === "completed") {
      completedShelfOpen = !completedShelfOpen;
      return;
    }
    let isOpen: boolean;
    if (section === "shared") isOpen = sharedSectionOpen = !sharedSectionOpen;
    else if (section === "working") isOpen = workingSectionOpen = !workingSectionOpen;
    else if (section === "cloud") isOpen = cloudSectionChoice = !cloudSectionOpen;
    else isOpen = snoozedShelfOpen = !snoozedShelfOpen;
    if (isOpen) tick().then(() => requestAnimationFrame(() => revealOpenedSection(section)));
  }
  function revealOpenedSection(section: SidebarSection) {
    if (!scrollEl) return;
    const header = scrollEl.querySelector<HTMLElement>(`[data-sidebar-section-header="${section}"]`);
    const rows = scrollEl.querySelectorAll<HTMLElement>(`[data-sidebar-section="${section}"]`);
    const lastRow = rows[rows.length - 1];
    if (!header || !lastRow) return;
    const padding = 8;
    const scrollRect = scrollEl.getBoundingClientRect();
    const hiddenBelow = lastRow.getBoundingClientRect().bottom - scrollRect.bottom + padding;
    if (hiddenBelow <= 0) return;
    const roomAboveHeader = header.getBoundingClientRect().top - scrollRect.top - padding;
    scrollEl.scrollTop += Math.min(hiddenBelow, Math.max(0, roomAboveHeader));
  }
  interface SnoozeTarget {
    rowKey: string;
    title: string;
  }
  let snoozeTargets = $state<SnoozeTarget[]>([]);
  let snoozeCustomTime = $state(false);
  let snoozeAnchor = $state<SnoozeAnchor | null>(null);
  let taskQuery = $state("");
  let sidebarNow = $state(Date.now());
  let taskSearchEl = $state<HTMLInputElement | null>(null);
  const searchedSessionRows = $derived(
    filterSidebarSessions(sidebarStore.sessionRows, taskQuery),
  );
  const searchedSharedRows = $derived(
    filterSidebarSessions(sidebarStore.sharedRows, taskQuery),
  );
  const searchedWorkingRows = $derived(
    filterSidebarSessions(sidebarStore.workingRows, taskQuery),
  );
  const searchedCloudRows = $derived(
    filterSidebarSessions(sidebarStore.cloudRows, taskQuery),
  );
  const searchedPinnedEntries = $derived(
    filterPinnedEntries(sidebarStore.pinnedEntries, taskQuery),
  );
  const openRows = $derived([
    ...searchedPinnedEntries.flatMap((entry) => (entry.row ? [entry.row] : [])),
    ...searchedSessionRows,
    ...searchedSharedRows,
    ...searchedWorkingRows,
    ...searchedCloudRows,
  ]);
  const isSearching = $derived(taskQuery.trim().length > 0);
  const searchedSnoozedTasks = $derived(
    filterSidebarSessions(sidebarStore.snoozedRows, taskQuery),
  );
  const searchedCompletedTasks = $derived(
    filterSidebarSessions(
      completedRowsWithinRetention(
        sidebarStore.completedRows,
        theme.sidebarCompletedRetentionDays,
        sidebarNow,
      ),
      taskQuery,
    ),
  );
  const isCompletedShelfExpanded = $derived(
    completedShelfOpen || (isSearching && searchedCompletedTasks.length > 0),
  );
  $effect(() => {
    if (!isCompletedShelfExpanded || searchedCompletedTasks.length === 0) return;
    const rows = searchedCompletedTasks.slice(0, 24);
    untrack(() => {
      const targets = rows.flatMap((row) => {
        if (row.tabIds.length > 0 || !row.sessionId) return [];
        const listed = sessionListStore.listed(row.sessionId);
        const target = listed ? listedSessionTarget(listed) : null;
        return target ? [target] : [];
      });
      if (!targets.length) return;
      void session.sessionLoader.hydrateMemory(targets, 24);
      void session.sessionLoader.warm(targets);
    });
  });
  const listInput: SidebarListInput = $derived({
    drafts: sidebarStore.draftRows,
    sessions: searchedSessionRows,
    shared: searchedSharedRows,
    pinned: searchedPinnedEntries,
    working: searchedWorkingRows,
    cloud: searchedCloudRows,
    snoozed: searchedSnoozedTasks,
    completed: searchedCompletedTasks,
    isSharedOpen: sharedSectionOpen || isSearching,
    isWorkingOpen: workingSectionOpen || isSearching,
    isCloudOpen: cloudSectionOpen || isSearching,
    isSnoozedOpen: snoozedShelfOpen,
    isCompletedOpen: isCompletedShelfExpanded,
    shelfRevealRowId: sidebarStore.shelfRevealRowId,
  });
  const rowReorder = new SidebarRowReorder();
  const rowLayout = $derived(sidebarRowLayoutOf(theme.sidebarRowLayout));
  const hoverActions = $derived(sidebarRowActionsOf(theme.sidebarRowActions));
  const listShared: SidebarListShared = $derived({
    scrollEl,
    motionMs: sessionListStore.isColdHydrating ? 0 : theme.sidebarMotionMs,
    rowHeightHint: sidebarRowHeightHint(rowLayout),
    isLoading: sessionListStore.isInitialLoading,
    taskRow,
    pinnedRow,
    onOpenDraft: openDraft,
    onDiscardDraft: discardDraft,
    onDragDraft: runtime.isTouchDevice ? undefined : dragDraft,
    onToggleSection: toggleSection,
    onCloseRow: closeRowByKey,
    onNestedOpenChange: setNestedOpenByKey,
    rowReorder,
    onMoveRow: (move) => void moveSidebarRow(sidebarStore, move.section, move.rowKey, move.destination),
  });
  const selectedTaskIds = new SvelteSet<string>();
  let selectionAnchorId = $state<string | null>(null);
  $effect(() => {
    const visibleIds = new Set(openRows.map((task) => task.id));
    for (const taskId of selectedTaskIds) {
      if (!visibleIds.has(taskId)) selectedTaskIds.delete(taskId);
    }
  });

  useKeybinding(
    "global.focus-sidebar-task-search",
    () => taskSearchEl?.focus(),
    { enabled: () => open },
  );

  onMount(() => {
    const clock = window.setInterval(() => {
      sidebarNow = Date.now();
    }, SIDEBAR_COMPLETED_RETENTION_CHECK_MS);
    return () => window.clearInterval(clock);
  });

  function personName(personKey: string | null): string | null {
    return personKey ? (memberByKey(sharesStore.directory, personKey)?.displayName ?? null) : null;
  }

  onMount(() =>
    sessionListStore.onNewShares((granted) => {
      sharedSectionOpen = true;
      for (const listed of granted) {
        if (!listed.share) continue;
        const { message, description } = shareToast(personName(listed.share.sharedBy), listed.title, listed.share.role);
        toasts.info(message, {
          description,
          action: {
            label: "Open",
            onAction: () => {
              void session.revealSession(listed.sessionId, listed.serverId).then((tabId) => {
                if (tabId === null) noticeUnopenableSession(listed.serverId, listed.sessionId);
                requestInputFocus();
              });
            },
          },
        });
      }
    }),
  );

  $effect(() => {
    if (sidebarStore.sharedRows.length > 0 && !sharesStore.directoryLoaded) {
      untrack(() => void sharesStore.loadDirectory().catch(() => {}));
    }
  });

  function filterToProject(projectKey: string | null) {
    sidebarStore.setProjectFilter(projectKey);
    if (scrollEl) scrollEl.scrollTop = 0;
    requestInputFocus();
  }

  function newSession() {
    session.drafts.openSessionDraft({ freshTask: true, via: "click" });
  }

  function startDraft() {
    newSession();
    requestInputFocus();
    onSessionSelect?.();
  }

  function startSidebarDraft(event: MouseEvent) {
    const scope = sidebarStore.scopedProject;
    if (!scope || event.shiftKey) {
      if (canStartSession) startDraft();
      return;
    }
    if (scope.key === CHATS_GROUP_KEY && canStartSession) {
      openChatDraft(session, "click");
    } else if (scopedCheckout) {
      const { projectRoot, serverId } = scopedCheckout;
      session.drafts.openSessionDraft({ freshTask: true, serverId, via: "click" }, projectRoot);
      requestInputFocus();
    } else {
      return;
    }
    onSessionSelect?.();
  }

  function openTaskPr(row: SidebarSession, choice: PrChoice): void {
    void session.prReview.openPullRequest(prOpenTarget(choice), { serverId: row.serverId ?? undefined, via: "click" });
  }

  function warmTaskPr(row: SidebarSession, choice: PrChoice): void {
    session.prReview.warmPullRequest(prOpenTarget(choice), { serverId: row.serverId ?? undefined });
  }

  function unlinkRowPr(row: SidebarSession, choice: PrChoice): (() => void) | null {
    const unlink = sidebarStore.pullRequestUnlink(row.serverId, sidebarStore.sessionIdOfRow(row), choice);
    if (!unlink) return null;
    return () =>
      void unlink().catch((error) =>
        toasts.error("Couldn't unlink pull request", {
          description: error instanceof Error ? error.message : String(error),
        }),
      );
  }

  function linkRowPr(row: SidebarSession): ((url: string) => Promise<void>) | undefined {
    const sessionId = sidebarStore.sessionIdOfRow(row);
    const serverId = row.serverId;
    const tabSession = row.tabIds[0] ? session.sessionFor(row.tabIds[0]) : null;
    if (!sessionId || !serverId || (tabSession && !tabSession.agentSessionId)) return undefined;
    if (!canDriveSession(serverId, sessionId)) return undefined;
    return (url) => sessionPullRequestsStore.link(serverId, sessionId, url);
  }

  function rowIssues(row: SidebarSession): readonly Issue[] {
    const tabId = row.tabIds[0];
    return tabId ? issuesOfTab(session, tabId) : session.issuesStore.tasksForSession(sidebarStore.sessionIdOfRow(row));
  }

  function rowIssueTab(row: SidebarSession): string | null {
    const tabId = row.tabIds[0];
    const sessionId = sidebarStore.sessionIdOfRow(row);
    if (!tabId || !row.serverId || !sessionId || !canDriveSession(row.serverId, sessionId)) return null;
    return tabId;
  }

  async function unlinkRowIssue(tabId: string, task: Issue): Promise<void> {
    try {
      await unlinkTabFromIssue(session, tabId, task);
    } catch (error) {
      toasts.error("Couldn't unlink the session from the issue", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
    requestInputFocus();
  }

  function openDraft(row: DraftRowModel) {
    sidebarStore.openDraftRow(row);
    requestInputFocus();
    onSessionSelect?.();
  }

  function discardDraft(row: DraftRowModel) {
    const undo = sidebarStore.discardDraftRow(row);
    requestInputFocus();
    if (!undo) return;
    toasts.show({
      message: `Discarded “${row.title}”`,
      actions: [
        {
          label: "Undo",
          onAction: () => {
            undo();
            requestInputFocus();
          },
        },
      ],
    });
  }

  function scrollActiveSessionIntoView() {
    if (!scrollEl) return;
    const activeEl = scrollEl.querySelector<HTMLElement>(
      '[aria-selected="true"]',
    );
    if (!activeEl) return;

    const scrollRect = scrollEl.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const padding = 8;

    if (activeRect.top < scrollRect.top + padding) {
      scrollEl.scrollTop += activeRect.top - scrollRect.top - padding;
    } else if (activeRect.bottom > scrollRect.bottom - padding) {
      scrollEl.scrollTop += activeRect.bottom - scrollRect.bottom + padding;
    }
  }

  $effect(() => {
    const activeBranchKey = sidebarStore.activeBranchKey;
    void activeBranchKey;

    tick().then(() => {
      requestAnimationFrame(scrollActiveSessionIntoView);
    });
  });

  let tooltipQuietAt = $state<{ x: number; y: number } | null>(null);
  $effect(() => {
    const from = tooltipQuietAt;
    if (!from) return;
    const move = (event: PointerEvent) => {
      if (Math.abs(event.clientX - from.x) + Math.abs(event.clientY - from.y) > 4) tooltipQuietAt = null;
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  });
  const isRowTooltipQuiet = $derived(tooltipQuietAt !== null || session.router.at("settings"));

  function activateTask(task: SidebarSession, event?: MouseEvent) {
    sidebarStore.acknowledgeRow(task);
    sidebarStore.prepareOpen(task);
    if (event && event.detail > 0) tooltipQuietAt = { x: event.clientX, y: event.clientY };
    requestInputFocus();
    const finish = () => {
      if (renamingTabId) return;
      void sidebarStore.selectTask(task);
      requestInputFocus();
      onSessionSelect?.();
    };
    if (!task.tabIds.length || (event?.detail ?? 0) === 0) {
      finish();
      return;
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(finish);
    });
  }

  function selectOrActivateTask(task: SidebarSession, event?: MouseEvent) {
    if (event?.metaKey || event?.ctrlKey) {
      if (!selectedTaskIds.delete(task.id)) selectedTaskIds.add(task.id);
      selectionAnchorId = task.id;
      return;
    }
    if (event?.shiftKey && selectionAnchorId) {
      const rows = openRows;
      const from = rows.findIndex((row) => row.id === selectionAnchorId);
      const to = rows.findIndex((row) => row.id === task.id);
      if (from >= 0 && to >= 0) {
        selectedTaskIds.clear();
        for (const row of rows.slice(
          Math.min(from, to),
          Math.max(from, to) + 1,
        )) {
          selectedTaskIds.add(row.id);
        }
        return;
      }
    }
    selectedTaskIds.clear();
    selectionAnchorId = null;
    activateTask(task, event);
    sidebarStore.setNestedOpen(task, true);
  }

  function selectedTasks(): SidebarSession[] {
    return openRows.filter((task) => selectedTaskIds.has(task.id));
  }

  const referenceSources: SessionReferenceSources = {
    sessionFor: (tabId) => session.sessionFor(tabId),
    serverIdFor: (tabId) => session.serverIdFor(tabId),
    listed: (sessionId) => sessionListStore.listed(sessionId),
  };

  function dragSessions(event: DragEvent, references: readonly SessionReference[]) {
    event.stopPropagation();
    if (!event.dataTransfer || references.length === 0) {
      event.preventDefault();
      return;
    }
    writeSessionDrag(event.dataTransfer, references);
  }

  function dragRow(event: DragEvent, task: SidebarSession) {
    const rows = selectedTaskIds.has(task.id) ? selectedTasks() : [task];
    dragSessions(event, referencesForRows(referenceSources, rows));
    const reorderData = event.defaultPrevented || rows.length !== 1 ? null : event.dataTransfer;
    if (reorderData) reorderData.effectAllowed = "all";
    rowReorder.begin(reorderData ? task.key : null, event.clientY);
  }

  function dragDraft(event: DragEvent, draft: DraftRowModel) {
    const reference = sidebarStore.draftReferenceForRow(draft);
    dragSessions(event, reference ? [reference] : []);
  }

  function dragChild(event: DragEvent, child: SidebarSessionChild) {
    dragSessions(event, referencesForRows(referenceSources, [{ tabIds: child.tabId ? [child.tabId] : [], sessionId: child.sessionId }]));
  }

  async function bulkComplete() {
    const rows = selectedTasks();
    const onScreenRow = session.showsConversation
      ? rows.find((task) => task.tabIds.includes(session.activeTabId))
      : undefined;
    const next = onScreenRow
      ? nextTaskAfterLeaving(openRows, onScreenRow.id, selectedTaskIds)
      : null;
    const blocked = rows.find((task) => completionBlocked(task.attention));
    if (blocked) {
      toasts.error(`“${blocked.title}” cannot be completed right now.`);
      return;
    }
    const completions = rows.map((row) => sidebarStore.completeTask(row));
    selectedTaskIds.clear();
    if (
      onScreenRow &&
      (session.showsConversation || session.router.destination.name === "draft")
    ) {
      navigateAfterLifecycleMove(next);
    }
    requestInputFocus();
    const results = await Promise.allSettled(completions);
    const failedIndex = results.findIndex((result) => result.status === "rejected");
    const failure = results[failedIndex];
    if (failure?.status === "rejected") {
      toasts.error(`Couldn't complete “${rows[failedIndex]!.title}”`, {
        description: failure.reason instanceof Error ? failure.reason.message : String(failure.reason),
      });
    }
  }

  function bulkArchive() {
    const rows = selectedTasks();
    selectedTaskIds.clear();
    for (const row of rows) sidebarStore.removeRow(row);
    requestInputFocus();
  }

  function renameSidebarItem(
    task: SidebarSession,
    child: SidebarSessionChild | null,
    next: string,
  ) {
    cancelRename();
    const tabId = child ? child.tabId : task.tabIds[0];
    if (tabId) void sidebarStore.renameSession(tabId, next);
  }

  function selectSession(child: SidebarSessionChild) {
    void sidebarStore.selectChild(child);
    requestInputFocus();
    onSessionSelect?.();
  }

  function closeSession(tabId: string) {
    sidebarStore.closeSidebarTab(tabId);
    requestInputFocus();
  }

  function removeChild(child: SidebarSessionChild) {
    const ownRow = child.tabId ? sidebarStore.rowForTab(child.tabId) : null;
    if (ownRow) sidebarStore.removeRow(ownRow);
    requestInputFocus();
  }

  function removeTask(task: SidebarSession) {
    sidebarStore.removeRow(task);
    requestInputFocus();
  }

  function completionBlocked(
    attention: SidebarSession["attention"] | SidebarSessionChild["attention"],
  ): boolean {
    return (
      attention === "running" ||
      attention === "awaiting" ||
      attention === "awaiting_plan" ||
      attention === "limited"
    );
  }

  function openSnooze(target: SnoozeTarget, anchor: SnoozeAnchor, customTime = false) {
    snoozeCustomTime = customTime;
    snoozeAnchor = anchor;
    snoozeTargets = [target];
  }

  function navigateAfterLifecycleMove(next: SidebarSession | null) {
    if (next) void sidebarStore.selectTask(next);
    else newSession();
    onSessionSelect?.();
  }

  function wakeRow(rowKey: string) {
    sidebarStore.snoozeRow(rowKey, null);
    requestInputFocus();
  }

  function confirmSnooze(until: number, note: string) {
    const targets = snoozeTargets;
    snoozeTargets = [];
    snoozeAnchor = null;
    applySnooze(targets, until, note);
  }

  function applySnooze(targets: SnoozeTarget[], until: number, note: string) {
    applySessionSnooze(session, sidebarStore, openRows, targets.map((target) => target.rowKey), until, note, navigateAfterLifecycleMove);
  }

  function setNestedOpenByKey(rowKey: string, isOpen: boolean) {
    const task = openRows.find((item) => item.key === rowKey);
    if (task) sidebarStore.setNestedOpen(task, isOpen);
  }

  function closeRowByKey(target: { rowKey?: string; tabId?: string }) {
    const task = target.rowKey ? openRows.find((item) => item.key === target.rowKey) : undefined;
    if (task) removeTask(task);
    else if (target.tabId) closeSession(target.tabId);
  }

  function openSessionContextMenu(
    event: MouseEvent,
    target:
      | {
          kind: "tab";
          tabId: string | null;
        }
      | { kind: "pinned"; pin: PinnedSession },
  ) {
    event.preventDefault();
    event.stopPropagation();
    sessionContextMenu = { ...target, x: event.clientX, y: event.clientY };
  }

  function closeSessionContextMenu() {
    sessionContextMenu = null;
  }


  function tabRowActions(menuTabId: string | null, menuPoint: SnoozeAnchor) {
    const actions = menuTabId ? tabSessionLifecycleActions(session, sidebarStore, menuTabId) : null;
    const snoozeRow = actions?.snoozeRow;
    return {
      ...actions,
      onStop:
        menuTabId && sidebarStore.childForTab(menuTabId).attention === "running"
          ? () => session.controls.interruptTabSession(menuTabId)
          : undefined,
      onSnooze: snoozeRow ? (until?: number) => {
        const target = { rowKey: snoozeRow.key, title: snoozeRow.title };
        if (until !== undefined) applySnooze([target], until, "");
        else openSnooze(target, menuPoint, true);
      } : undefined,
    };
  }

  function listedRowActions(row: SidebarSession) {
    return {
      onArchive: sidebarStore.canArchive(row) ? () => removeTask(row) : undefined,
      onPin: row.serverId && sidebarStore.canPinSession(row.sessionId)
        ? () => sidebarStore.toggleRowPin(row)
        : undefined,
    };
  }

  function regeneratePinnedTitle(pin: PinnedSession) {
    return () => sidebarStore.regeneratePinnedSessionTitle(pin);
  }

  function openPinnedInSplit(pin: PinnedSession) {
    return () => void openPinnedSessionInSplit(pin);
  }

  function openRowContextMenu(
    event: MouseEvent | PointerEvent,
    task: SidebarSession,
  ) {
    if (task.tabIds[0]) {
      openSessionContextMenu(event, { kind: "tab", tabId: task.tabIds[0] });
      return;
    }
    if (task.sessionId) openListedContextMenu(event, task.sessionId, task.serverId, task);
  }

  function openListedContextMenu(
    event: MouseEvent | PointerEvent,
    sessionId: string,
    serverId: string | null,
    row: SidebarSession | null,
  ) {
    event.preventDefault();
    event.stopPropagation();
    sessionContextMenu = { kind: "listed", sessionId, serverId, row, x: event.clientX, y: event.clientY };
  }

  function openChildContextMenu(
    event: MouseEvent | PointerEvent,
    child: SidebarSessionChild,
  ) {
    if (!child.tabId && child.sessionId) {
      openListedContextMenu(event, child.sessionId, child.serverId, null);
      return;
    }
    openSessionContextMenu(event, { kind: "tab", tabId: child.tabId ?? null });
  }

  async function openPinnedSessionInSplit(pin: PinnedSession) {
    const openTabId = sidebarStore.openTabIdForPinned(pin);
    const splitTabId =
      openTabId ??
      (await session.opening.resumeSession(
        {
          provider: pin.provider,
          sessionId: pin.sessionId,
          serverId: pin.serverId,
          slug: null,
          firstMessage: pin.title,
          lastTimestamp: new Date(pin.pinnedAt).toISOString(),
          size: 0,
          cwd: pin.cwd,
          projectPath: "",
        },
        { background: true },
      ));
    session.openTabAsSurface(splitTabId);
    onSessionSelect?.();
  }
</script>

{#snippet pinnedRow(pin: PinnedSession)}
  {@const openTabId = sidebarStore.openTabIdForPinned(pin)}
  {@const automationId = openTabId ? sidebarStore.rowForTab(openTabId)?.automationId : sessionListStore.listed(pin.sessionId)?.automationId}
  {@const projectId = openTabId ? sidebarStore.rowForTab(openTabId)?.projectId : sessionListStore.listed(pin.sessionId)?.projectId}
  <PinnedSessionRow
    {isGuest}
    isTooltipQuiet={isRowTooltipQuiet}
    {pin}
    {projectId}
    isAutomation={!!automationId}
    automationName={sidebarStore.automationName(automationId, pin.serverId)}
    isCurrentSession={!!openTabId && openTabId === session.onScreenTabId}
    onOpen={() => {
      void sidebarStore.openPinnedSession(pin);
      onSessionSelect?.();
    }}
    onUnpin={() => {
      void sidebarStore.unpinSession(pin);
      requestInputFocus();
    }}
    onMore={(event) => openSessionContextMenu(event, { kind: "pinned", pin })}
  />
{/snippet}

{#snippet taskRow(task: SidebarSession, inFolder: boolean)}
  {@const prChoices = sidebarStore.prChoicesFor(task)}
  {@const sessionId = sidebarStore.sessionIdOfRow(task)}
  {@const issueTabId = task.linkedTask ? rowIssueTab(task) : null}
  <SidebarRow
    {task}
    isPinned={sidebarStore.isPinned(sessionId, task.serverId)}
    onTogglePin={task.serverId && sidebarStore.canPinSession(sessionId) ? () => {
      void sidebarStore.toggleRowPin(task).catch((error) =>
        toasts.error("Couldn't change the pin", { description: error instanceof Error ? error.message : String(error) }),
      );
      requestInputFocus();
    } : undefined}
    shareOwner={task.share ? (memberByKey(sharesStore.directory, task.share.ownerKey) ?? null) : null}
    prChip={prChipForChoices(prChoices)}
    {prChoices}
    layout={rowLayout}
    actions={hoverActions}
    onCommand={(id) => void runSidebarRowCommand(session, task, id)}
    onPath={sidebarStore.onScreenRowId === task.id}
    bulkSelected={selectedTaskIds.has(task.id)}
    sessions={sidebarStore.sessionsFor(task)}
    {isGuest}
    nestedSessions={sidebarStore.nestedSessionsFor(task)}
    {inFolder}
    isNestedOpen={sidebarStore.isNestedOpen(task)}
    onToggleNested={() => sidebarStore.toggleNestedSessions(task)}
    onScreenTabId={session.onScreenTabId}
    {renamingTabId}
    onSelect={(event) => selectOrActivateTask(task, event)}
    isTooltipQuiet={isRowTooltipQuiet}
    onPressStart={() => sidebarStore.prepareOpen(task)}
    onRest={(isResting) => sidebarStore.restOn(task, isResting)}
    onStartRename={(child) => startRename(child ? child.tabId : task.tabIds[0])}
    onRename={(child, next) => renameSidebarItem(task, child, next)}
    onRenameCancel={cancelRename}
    onMore={(event) => openRowContextMenu(event, task)}
    canSnooze={sidebarStore.canShelve(task)}
    onSnooze={(anchor) =>
      openSnooze({ rowKey: task.key, title: task.title }, anchor)}
    onWake={() => wakeRow(task.key)}
    onComplete={() => void completeSidebarSession(sidebarStore, task)}
    onClose={() => removeTask(task)}
    onOpenPr={(choice) => openTaskPr(task, choice)}
    onWarmPr={(choice) => warmTaskPr(task, choice)}
    onUnlinkPr={(choice) => unlinkRowPr(task, choice)}
    onLinkPr={linkRowPr(task)}
    onOpenIssue={(taskId) => session.goToTask(taskId, "click")}
    issuesOf={() => rowIssues(task)}
    onUnlinkIssue={issueTabId ? (issue) => void unlinkRowIssue(issueTabId, issue) : undefined}
    onLinkIssue={issueTabId ? () => (session.ui.linkPrompt = { kind: "session-task", tabId: issueTabId }) : undefined}
    onSelectSession={selectSession}
    onMoreSession={openChildContextMenu}
    onDragRow={runtime.isTouchDevice ? undefined : (event) => dragRow(event, task)}
    onDragSession={runtime.isTouchDevice ? undefined : dragChild}
    onCloseSession={removeChild}
  />
{/snippet}

<SidePanel
  side="left"
  region="session-sidebar"
  {open}
  {managedWidth}
  {staysAsColumn}
  isElevated={false}
  minWidth={SIDEBAR_MIN_WIDTH}
  maxWidth={SIDEBAR_MAX_WIDTH}
  background="color-mix(in oklch, var(--card) 99%, var(--foreground))"
  headerOnDark={isOnDarkSky}
>
  {#snippet backdrop()}
    {#if skyScene}
      <SidebarSky scene={skyScene} />
    {/if}
  {/snippet}
  {#snippet headerLeading()}
    <SidebarBrand onDarkSky={isOnDarkSky} onclick={canStartSession ? startDraft : undefined} />
  {/snippet}
  {#snippet headerActions()}
    <HistoryNavButtons />
  {/snippet}

  <div
    class="flex min-h-0 flex-1"
    style:margin-top={skyScene ? `${SKY_HEADER_DROP_REM}rem` : undefined}
  >
  <SidebarPlaces />
  <div
    class="flex min-w-0 flex-1 flex-col {open
      ? 'transition-opacity duration-180 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none'
      : 'invisible opacity-0 [transition:opacity_180ms_cubic-bezier(0.2,0,0,1),visibility_0s_240ms] motion-reduce:transition-none'}"
    aria-hidden={!open}
  >
  <div class="flex-shrink-0">
    {#snippet taskSearch()}
      <label
        class="group/search relative block min-w-0 rounded-lg transition-[background-color] duration-150 hover:bg-[color-mix(in_oklch,var(--foreground)_4%,transparent)] focus-within:bg-[color-mix(in_oklch,var(--foreground)_4%,transparent)]"
      >
        <MagnifyingGlassIcon
          size={14}
          class="pointer-events-none absolute top-1/2 left-0.5 -translate-y-1/2 text-[color-mix(in_oklch,var(--foreground)_45%,transparent)] transition-colors duration-150 group-focus-within/search:text-[color-mix(in_oklch,var(--foreground)_70%,transparent)]"
          aria-hidden="true"
        />
        <input
          bind:this={taskSearchEl}
          bind:value={taskQuery}
          type="search"
          placeholder="Search"
          aria-label="Search sidebar sessions"
          title={`Search sidebar sessions (${comboHint("global.focus-sidebar-task-search")})`}
          class="w-full h-7 rounded-lg border-0 bg-transparent pr-8 pl-[1.5625rem] text-workspace-chrome tracking-[-0.006em] text-foreground outline-none placeholder:text-[color-mix(in_oklch,var(--foreground)_45%,transparent)] [&::-webkit-search-cancel-button]:hidden"
          onkeydown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            if (taskQuery) taskQuery = "";
            else requestInputFocus();
          }}
        />
        {#if taskQuery}
          <button
            type="button"
            class="absolute top-1/2 right-1 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-[background-color,color,scale] duration-150 hover:bg-[color-mix(in_oklch,var(--foreground)_8%,transparent)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.96]"
            aria-label="Clear session search"
            onclick={() => {
              taskQuery = "";
              taskSearchEl?.focus();
            }}
          >
            <XIcon size={11} weight="bold" />
          </button>
        {:else}
          <kbd
            class="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 font-sans text-xs leading-none font-medium text-[color-mix(in_oklch,var(--foreground)_35%,transparent)] opacity-0 transition-opacity duration-150 group-hover/search:opacity-100 group-focus-within/search:opacity-0"
            aria-hidden="true"
            >{comboHint("global.focus-sidebar-task-search")}</kbd
          >
        {/if}
      </label>
    {/snippet}
    {#snippet sidebarActions()}
      {#if canStartSession || scopedCheckout}
      <button
        type="button"
        class="relative flex size-6 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-[background-color,color,scale] duration-150 hover:bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring active:scale-[0.96] pointer-coarse:tap-area pointer-coarse:before:absolute pointer-coarse:before:left-1/2 pointer-coarse:before:top-1/2 pointer-coarse:before:size-10 pointer-coarse:before:-translate-x-1/2 pointer-coarse:before:-translate-y-1/2 pointer-coarse:before:content-['']"
        aria-label="New draft"
        title="New draft"
        disabled={!!sidebarStore.scopedProject && sidebarStore.scopedProject.key !== CHATS_GROUP_KEY && !scopedCheckout}
        onclick={startSidebarDraft}
      >
        <PlusIcon class="size-4" />
      </button>
      {/if}
    {/snippet}
    <SidebarActionBar
      scopedProject={sidebarStore.scopedProject}
      projectChoices={sidebarStore.projectFilterChoices}
      onFilter={filterToProject}
      onAddProject={isGuest ? undefined : () => window.dispatchEvent(new CustomEvent("solus:open-project"))}
      leading={taskSearch}
      trailing={sidebarActions}
    />
  </div>

  {#if selectedTaskIds.size > 0}
    <div
      class="mx-3.5 mb-2 flex min-h-9 items-center gap-1 rounded-lg border border-border bg-popover px-2 shadow-sm"
    >
      <span class="mr-auto text-xs font-medium"
        >{selectedTaskIds.size} selected</span
      >
      <button
        type="button"
        class="rounded-lg px-2 py-1 text-xs hover:bg-accent"
        onclick={() => void bulkComplete()}>Complete</button
      >
      <button
        type="button"
        class="rounded-lg px-2 py-1 text-xs hover:bg-accent"
        onclick={(event) => {
          // A session that has not started cannot be snoozed and stays where it is.
          const targets = selectedTasks()
            .filter((row) => sidebarStore.canShelve(row))
            .map((row) => ({ rowKey: row.key, title: row.title }));
          if (!targets.length) return;
          snoozeCustomTime = false;
          snoozeAnchor = event.currentTarget;
          snoozeTargets = targets;
        }}>Snooze…</button
      >
      <button
        type="button"
        class="rounded-lg px-2 py-1 text-xs text-destructive hover:bg-destructive/10"
        onclick={bulkArchive}>Archive</button
      >
      <button
        type="button"
        class="rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-accent"
        onclick={() => selectedTaskIds.clear()}>Clear</button
      >
    </div>
  {/if}

  <div
    bind:this={scrollEl}
    class="@container min-h-0 flex-1 overflow-y-auto px-3.5 pt-2 pb-3.5 [scrollbar-gutter:stable]"
    style="-webkit-overflow-scrolling:touch; overscroll-behavior-y:contain"
  >
    {#if theme.sidebarView === "project"}
      <SessionProjectView input={listInput} list={listShared} {isSearching} {onSessionSelect} />
    {:else}
      <SessionStatusView input={listInput} list={listShared} />
    {/if}
  </div>
  <HostLoadNotices />

  </div>
  </div>
</SidePanel>

{#if sessionContextMenu}
  {#if sessionContextMenu.kind === "tab"}
    {@const menuTabId = sessionContextMenu.tabId}
    <SessionContextMenu
      x={sessionContextMenu.x}
      y={sessionContextMenu.y}
      tabId={menuTabId}
      showSplit
      onStartRename={startRename}
      rowActions={tabRowActions(menuTabId, { x: sessionContextMenu.x, y: sessionContextMenu.y })}
      onCloseTab={closeSession}
      closeTabLabel="Close Tab"
      closeTabIsDestructive={false}
      onClose={closeSessionContextMenu}
    />
  {:else if sessionContextMenu.kind === "listed"}
    {@const listedRow = sessionContextMenu.row}
    <SessionContextMenu
      x={sessionContextMenu.x}
      y={sessionContextMenu.y}
      sessionId={sessionContextMenu.sessionId}
      serverId={sessionContextMenu.serverId}
      rowActions={listedRow ? listedRowActions(listedRow) : null}
      onClose={closeSessionContextMenu}
    />
  {:else}
    {@const pin = sessionContextMenu.pin}
    <SessionContextMenu
      x={sessionContextMenu.x}
      y={sessionContextMenu.y}
      tabId={sidebarStore.openTabIdForPinned(pin) ?? null}
      sessionId={pin.sessionId}
      serverId={pin.serverId ?? null}
      showSplit
      onRegenerateTitle={regeneratePinnedTitle(pin)}
      onOpenInSplit={openPinnedInSplit(pin)}
      onClose={closeSessionContextMenu}
    />
  {/if}
{/if}

{#if snoozeTargets.length > 0 && snoozeAnchor}
  <SnoozeTaskMenu
    customTime={snoozeCustomTime}
    anchor={snoozeAnchor}
    taskTitle={snoozeTargets.length === 1
      ? snoozeTargets[0].title
      : `${snoozeTargets.length} selected sessions`}
    limitResetsAt={snoozeTargets.length === 1
      ? sidebarStore.allRows.find((row) => row.key === snoozeTargets[0].rowKey)?.limitResetsAt
      : undefined}
    onConfirm={(until, note) => void confirmSnooze(until, note)}
    onClose={() => {
      snoozeTargets = [];
      snoozeAnchor = null;
      requestInputFocus();
    }}
  />
{/if}
