<script lang="ts">
  import PrUrlInspector from "./PrUrlInspector.svelte";
  import PrSavedViews from "./PrSavedViews.svelte";
  import { capturePrView, applyPrView } from "./lib/pr-saved-views";
  import type { PrViewFilters } from "@solus/contracts/pr-views";
  import { PR_SORT_OPTIONS } from "@solus/contracts/pr-views";
  import { localApi } from "@solus/client-core/local-api";
  import { onDestroy, tick, untrack } from "svelte";
  import { fly } from "svelte/transition";
  import { SvelteMap } from "svelte/reactivity";
  import type { PrFilter, PullRequest } from "@solus/contracts/providers";
  import {
    getClientShellContext,
    getSurfaceContext,
    getPullRequestsContext,
    runtime,
    projectsStore,
    codebasesStore,
    serversStore,
  } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import {
    useKeybinding,
    useScope,
  } from "../../lib/keybindings/use-keybinding.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { codebaseIdFromScope } from "@solus/client-core/codebases";
  import { hostKey } from "@solus/client-core/host-key";
  import { isWaitingForHost } from "@solus/client-core/host-readiness";
  import { PAGE_SECONDARY_BTN } from "../../lib/page-chrome";
  import {
    ListEmpty,
    ListPage,
    ListProjectFilter,
    syncStamp,
    virtualGroupItems,
    type ListGroupSpec,
    type ListProjectOption,
  } from "../ui/list-page";
  import type { PrChecksState, PrSortMode } from "./lib/pr-utils";
  import { arrangePrList } from "./lib/pr-list-arrange";
  import {
    showsPrDetailPanel,
    prHostAnswered,
    showsPrPageSkeleton,
    type ScopeSwitchPhase,
  } from "./lib/pr-list-loading";
  import { isAuthoredBy, isReviewRequestedFrom, PR_LIST_LOAD_CAP, prFetchScope, prGroups, prTimeLabelsMoved, type PrRowContext, type PrRowSpec } from "./lib/prs-list-view";
  import { PrListSearch } from "./lib/pr-list-search.svelte";
  import { prListPreferencesOf, writePrListPreferences } from "./lib/pr-list-memory";
  import type { PrListRead, ProjectPrs } from "../../contexts/prs/prs.store.svelte";
  import type { PrReviewTab } from "../../contexts/prs/pr-view.svelte";
  import { flattenQualifiedProjects, qualifiedKeyOf, qualifiedPrKey, type PrTarget } from "./lib/pr-cross-project";
  import { prUrlTarget } from "./lib/pr-url-project";
  import { repositoryContext } from "../../contexts/prs/linked-pr";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { isSolusApiId } from "@solus/contracts/uplink";
  import {
    prInboxFailure,
    type PrInboxFailure,
  } from "./lib/pr-inbox-failure";
  import PrDetailPanel from "./PrDetailPanel.svelte";
  import PrListBody from "./PrListBody.svelte";
  import PrContextMenu from "./PrContextMenu.svelte";
  import PrActionConfirm from "../pr-review/PrActionConfirm.svelte";
  import {
    prMergeConfirmation,
    prRowActionForKey,
    prRowActions,
    runPrRowAction,
    type PrRowActionKind,
  } from "./lib/pr-row-actions";
  import { ShiftHeld } from "./lib/shift-held.svelte";
  import { RestPrefetch } from "./lib/pr-rest-prefetch";
  import PrListLoading from "./PrListLoading.svelte";
  import PrsPageSkeleton from "./PrsPageSkeleton.svelte";
  import PrListToolbar from "./PrListToolbar.svelte";
  import PrListStates from "./PrListStates.svelte";
  import PrReviewActions from "./PrReviewActions.svelte";
  import PrCondensedCrumbs from "./PrCondensedCrumbs.svelte";
  import DetailPanelResizeHandle from "../ui/list-page/DetailPanelResizeHandle.svelte";
  import { FoldingToolbar } from "../ui/list-page/folding-toolbar.svelte";
  import {
    canSplitDetailPanel,
    clampDetailPanelWidth,
    detailPanelWidth,
    readSavedDetailPanelWidth,
    saveDetailPanelWidth,
  } from "../ui/list-page/detail-panel-width";
  import { clearPrFilters, prAuthorOptions, prClientFilterKey, prFilterGroups, prLabelOptions, prMenuQualifiers, withHostChoices } from "./lib/pr-filter-menu";
  import { PrFilterOptionsStore } from "../../contexts/prs/pr-filter-options.store.svelte";
  import { BoundedPageFill } from "@solus/client-core/bounded-page-fill";
  import { PrReviewSelection } from "./lib/pr-review-selection.svelte";
  import { queueReviewGuides } from "./lib/pr-guide-batch";
  import { reviewLensStore } from "../review/review-lens.store.svelte";
  import { PrPageScope } from "./lib/pr-page-scope.svelte";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import type { InlinePageProps } from "../ui/lib/pane-surface";

  let { paneId }: InlinePageProps = $props();

  const session = getSurfaceContext();
  const shell = getClientShellContext();
  const workspace = session.workspace;
  const pullRequests = getPullRequestsContext();
  const pane = paneActions(() => paneId);
  const store = pullRequests.projects;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const open = $derived(workspace?.router.at("prs") ?? true);

  const listView = $derived(pullRequests.view.listView);
  let searchEl = $state<HTMLInputElement | null>(null);
  let listEl = $state<HTMLDivElement | undefined>();
  let contentHeight = $state(0);
  let pageWidth = $state(0);
  const viewerLogins = new SvelteMap<string, string>();
  let prContextMenu = $state<{ pr: PullRequest; x: number; y: number } | null>(null);

  const shiftHeld = new ShiftHeld();
  $effect(() => {
    if (!open) return;
    return shiftHeld.listen(window);
  });
  let mergeKey = $state<string | null>(null);
  let mergeConfirmOpen = $state(false);

  let now = $state(Date.now());
  $effect(() => {
    if (!open) return;
    const interval = setInterval(() => {
      const next = Date.now();
      if (prTimeLabelsMoved(activeItems, now, next)) now = next;
    }, 30_000);
    return () => clearInterval(interval);
  });

  $effect(() => {
    const preferences = prListPreferencesOf(listView);
    untrack(() => writePrListPreferences(preferences));
  });

  const pageScope = new PrPageScope(
    session,
    () => pullRequests.view.hostFilterId,
    () => pullRequests.view.codebaseId,
  );
  $effect(() => {
    if (open) return untrack(() => codebasesStore.watch());
  });
  $effect(() => {
    const codebaseId = pageScope.codebaseId;
    if (open && codebaseId) return untrack(() => codebasesStore.watchMembers(codebaseId));
  });

  const reviewSelection = new PrReviewSelection({
    rows: () => sections.flatMap((section) => section.prs),
    keyOf: (pr) => keyOf(pr),
    projectOf: (pr) => {
      const owner = pageScope.aggregate ? qualified.byPr.get(pr) : undefined;
      return owner ? `${owner.serverId}\0${owner.projectRoot}` : "";
    },
  });
  const selected = $derived(reviewSelection.selected);

  let scopeSwitch = $state<ScopeSwitchPhase>("idle");

  const shown = $derived(store.at(pageScope.serverId, pageScope.projectPath));
  const qualified = $derived(
    flattenQualifiedProjects(pageScope.projectTargets.map((project) => ({
      ...project,
      items: store.at(project.serverId, project.projectRoot)?.items ?? [],
    }))),
  );
  const aggregateKeyFor = $derived(qualifiedKeyOf(qualified.byPr));
  const allProjectScopes = $derived(
    pageScope.projectTargets.flatMap((project) => store.at(project.serverId, project.projectRoot) ?? []),
  );
  const paginating = $derived(pageScope.aggregate ? allProjectScopes : shown ? [shown] : []);
  const hasMorePullRequests = $derived(paginating.some((project) => project.hasMore));
  const loadingMorePullRequests = $derived(paginating.some((project) => project.loadingMore));
  const allProjectsLoading = $derived(allProjectScopes.some((project) => project.loading));
  const activeRefreshing = $derived(
    pageScope.aggregate ? allProjectsLoading || pageScope.membershipRefreshing : (shown?.loading ?? false),
  );

  const SORT_OPTIONS = PR_SORT_OPTIONS;

  const fetchScope = $derived(prFetchScope(listView.statusKeys));

  const search = new PrListSearch(() => listView.query, () => prMenuQualifiers(listView));
  const listFilter = $derived<PrFilter>(
    search.hostQuery ? { state: fetchScope, query: search.hostQuery } : { state: fetchScope },
  );

  const activeItems = $derived(
    pageScope.aggregate
      ? qualified.items
      : pageScope.projectPath
        ? (shown?.items ?? [])
        : [],
  );
  const loadCapped = $derived(activeItems.length >= PR_LIST_LOAD_CAP);
  const hostsConnecting = $derived(
    pageScope.projectOptions.some(
      (option) => isWaitingForHost(serversStore.readinessFor(option.serverId).readiness),
    ),
  );
  const activeScopeReading = $derived(
    pageScope.aggregate
      ? allProjectsLoading || (pageScope.allProjects ? hostsConnecting : pageScope.membershipLoading)
      : (shown?.loading ?? false),
  );
  const activeLoading = $derived(
    pageScope.aggregate ? activeScopeReading && activeItems.length === 0 : activeScopeReading,
  );
  const hostAnswered = $derived(
    !(pageScope.allProjects && hostsConnecting) && !pageScope.membershipLoading &&
      prHostAnswered(pageScope.aggregate ? allProjectScopes : shown ? [shown] : [], search.typedHostQuery),
  );
  const projectsFailure = $derived(
    pageScope.aggregate
      ? prInboxFailure(
          [
            ...pageScope.membershipFailures,
            ...pageScope.projectTargets.flatMap((project) => {
              const scope = store.at(project.serverId, project.projectRoot);
              return scope ? [{ serverId: project.serverId, label: project.label, error: scope.error }] : [];
            }),
          ],
          activeItems.length > 0,
        )
      : ({ kind: "none", placement: "none" } satisfies PrInboxFailure),
  );

  const rowContext = $derived<PrRowContext>({
    guideStatus: (pr) => {
      const scope = lookupScopeFor(pr);
      return scope
        ? pullRequests.guides.statusFor(scope.serverId, scope.ctx, pr.number)
        : undefined;
    },
    lensJob: (pr) => {
      const scope = lookupScopeFor(pr);
      return scope ? reviewLensStore.pullRequestJobFor(scope.serverId, { ...pr.baseRepo, number: pr.number }) : null;
    },
    hasLens: hasSavedLens,
    isMine: (pr) => isAuthoredBy(pr, viewerLoginFor(pr)),
    isReviewRequested: (pr) => isReviewRequestedFrom(pr, viewerLoginFor(pr)),
  });

  function viewerLoginFor(pr: PullRequest): string | null {
    const owner = pageScope.aggregate ? qualified.byPr.get(pr) : undefined;
    const serverId = owner?.serverId ?? pageScope.serverId;
    const projectPath = owner?.projectRoot ?? pageScope.projectPath;
    return serverId && projectPath
      ? (viewerLogins.get(hostKey(serverId, projectPath)) ?? null)
      : null;
  }

  function currentChecksState(pr: PullRequest): PrChecksState | null {
    return pr.checksState && pr.checksState !== "none" ? pr.checksState : null;
  }

  const arranged = $derived(
    arrangePrList(activeItems, listView, { typed: search.typed, hostAnswered }, {
      rowContext,
      viewerLogin: viewerLoginFor,
      checksState: currentChecksState,
      hasGuide: (pr) => {
        const scope = lookupScopeFor(pr);
        return !!scope && !!pullRequests.guides.metadataFor(scope.serverId, scope.ctx, pr.number)?.generatedAt;
      },
      hasLens: hasSavedLens,
    }),
  );

  function hasSavedLens(pr: PullRequest): boolean {
    const scope = lookupScopeFor(pr);
    return !!scope && reviewLensStore.hasSavedPrLens(scope.serverId, { ...pr.baseRepo, number: pr.number });
  }
  const { searched, filtered, sectioned, sections } = $derived(arranged);
  const showPageSkeleton = $derived(
    showsPrPageSkeleton(scopeSwitch, activeLoading, activeItems.length, listView.query.trim() !== ""),
  );

  const rowKeyOf = $derived(pageScope.aggregate ? aggregateKeyFor : undefined);
  const groups = $derived(
    prGroups(
      sections,
      rowContext,
      now,
      rowKeyOf,
      pageScope.aggregate ? (pr) => qualified.byPr.get(pr)?.label ?? null : undefined,
    ),
  );
  const isSectionOpen = (key: string) => !listView.collapsedGroups[key];
  const virtualItems = $derived(
    virtualGroupItems<ListGroupSpec<PrRowSpec>, PrRowSpec>(groups, (row) => row.key, (group) => isSectionOpen(group.key)).filter(
      (item) => sectioned || item.kind === "row",
    ),
  );
  const activeVirtualKey = $derived(
    virtualItems.find(
      (item) => item.kind === "row" && item.row.key === selectedKey,
    )?.key ?? null,
  );

  const filterOptions = new PrFilterOptionsStore(() => paginating);
  $effect(() => () => filterOptions.dispose());

  const filterGroups = $derived(
    prFilterGroups(
      listView,
      {
        authors: withHostChoices(prAuthorOptions(searched), filterOptions.choices.author, "author"),
        labels: withHostChoices(prLabelOptions(searched), filterOptions.choices.label, "label"),
        search: (field, query) => filterOptions.search(field, query),
      },
      (next) => (listView.statusKeys = next),
    ),
  );
  const crumbGroups = $derived(
    filterGroups.filter((group) => group.key === "state" || group.key === "involvement"),
  );

  const synced = syncStamp(() => activeRefreshing);

  const listNavigationItems = $derived(
    sections.filter((section) => !sectioned || isSectionOpen(section.key)).flatMap((section) => section.prs),
  );
  const keyOf = $derived((pr: PullRequest) => rowKeyOf?.(pr) ?? String(pr.number));

  $effect(() => {
    if (pageScope.aggregate) return;
    const order = listNavigationItems.map((pr) => pr.number);
    untrack(() => {
      pullRequests.view.listOrder = order;
    });
  });

  let aggregateSelectedKey = $state<string | null>(null);
  let aggregateOpenKey = $state<string | null>(null);

  const selectedKey = $derived(
    pageScope.aggregate
      ? aggregateSelectedKey
      : (listView.selectedNumber !== null ? String(listView.selectedNumber) : null),
  );
  let unlistedOpen = $state.raw<{ key: string; pr: PullRequest; target: PrTarget } | null>(null);
  const openKey = $derived(
    pageScope.aggregate
      ? aggregateOpenKey
      : (listView.openNumber !== null ? String(listView.openNumber) : (unlistedOpen?.key ?? null)),
  );

  function prByKey(key: string): PullRequest | undefined {
    return pageScope.aggregate
      ? qualified.byKey.get(key)?.pr
      : (shown?.items ?? []).find((pr) => String(pr.number) === key);
  }

  function targetFor(pr: PullRequest): PrTarget | null {
    const owner = pageScope.aggregate ? qualified.byPr.get(pr) : undefined;
    if (owner) return { api: owner.api, serverId: owner.serverId, ctx: owner.ctx }
    if (!pageScope.api || !pageScope.serverId) return null;
    return { api: pageScope.api, serverId: pageScope.serverId, ctx: pageScope.ctx() };
  }

  const lookupCtx = $derived.by(() => {
    void pageScope.projectPath;
    return untrack(() => pageScope.ctx());
  });

  function lookupScopeFor(pr: PullRequest): Pick<PrTarget, "serverId" | "ctx"> | null {
    const owner = pageScope.aggregate ? qualified.byPr.get(pr) : undefined;
    if (owner) return owner;
    return pageScope.serverId ? { serverId: pageScope.serverId, ctx: lookupCtx } : null;
  }

  const selectedPr = $derived(selectedKey ? (prByKey(selectedKey) ?? null) : null);
  const mergePr = $derived(mergeKey ? (prByKey(mergeKey) ?? null) : null);

  const openPr = $derived(
    openKey ? (prByKey(openKey) ?? (unlistedOpen?.key === openKey ? unlistedOpen.pr : null)) : null,
  );
  const openTarget = $derived(
    openPr && unlistedOpen?.pr === openPr ? unlistedOpen.target : openPr ? targetFor(openPr) : null,
  );
  const openPanel = $derived(
    openPr && openTarget && openKey ? { pr: openPr, target: openTarget, key: openKey } : null,
  );
  const panelOpen = $derived(
    showsPrDetailPanel(openPr !== null, openTarget !== null),
  );
  const roomForSplit = $derived(canSplitDetailPanel(pageWidth));
  let savedPanelWidth = $state(readSavedDetailPanelWidth("prs"));
  const panelWidth = $derived(detailPanelWidth("prs", savedPanelWidth, pageWidth));
  const maxPanelWidth = $derived(clampDetailPanelWidth(Number.POSITIVE_INFINITY, pageWidth));
  const panelFullScreen = $derived(
    panelOpen && (listView.panelFullScreen || !roomForSplit),
  );
  const splitList = $derived(panelOpen && !panelFullScreen);

  const fold = new FoldingToolbar(
    () => listView.scrollTop,
    () => !!listView.query,
    () => searchEl,
  );
  const condensed = $derived(fold.condensed);

  function closePanel() {
    clearPanelState();
    void tick().then(() => {
      const selectedRow = listEl?.querySelector<HTMLElement>(
        '[data-selected="true"]',
      );
      if (selectedRow) selectedRow.focus();
      else searchEl?.focus();
    });
  }

  function clearPanelState() {
    if (pageScope.aggregate) aggregateOpenKey = null;
    else listView.openNumber = null;
    unlistedOpen = null;
    listView.panelFullScreen = false;
  }

  function toggleFullScreen() {
    listView.panelFullScreen = !listView.panelFullScreen;
  }

  function openPrContextMenu(event: MouseEvent, pr: PullRequest) {
    event.preventDefault();
    event.stopPropagation();
    if (pageScope.aggregate) aggregateSelectedKey = keyOf(pr);
    else listView.selectedNumber = pr.number;
    prContextMenu = { pr, x: event.clientX, y: event.clientY };
  }

  function requestRowAction(pr: PullRequest, kind: PrRowActionKind) {
    const disabledReason = prRowActions(pr).find((action) => action.kind === kind)?.disabledReason;
    if (disabledReason) toasts.info(disabledReason);
    else if (kind === "merge") {
      mergeKey = keyOf(pr);
      mergeConfirmOpen = true;
    } else void runRowAction(pr, kind);
  }

  async function runRowAction(pr: PullRequest, kind: PrRowActionKind) {
    const target = targetFor(pr);
    if (!target) return;
    await runPrRowAction(store.get(target.api, target.serverId, target.ctx).get(pr.number), kind);
  }


  let lastNotifiedPartialFailure = "";

  function notifyPartialFailure(): void {
    const failure = projectsFailure;
    if (failure.placement !== "toast") {
      lastNotifiedPartialFailure = "";
      return;
    }
    const key = failure.kind === "github-auth"
      ? `auth:${failure.serverId}`
      : `${failure.summary}\n${failure.detail}`;
    if (key === lastNotifiedPartialFailure) return;
    lastNotifiedPartialFailure = key;
    if (failure.kind === "github-auth") {
      toasts.error("GitHub is not connected", {
        action: {
          label: "Connect GitHub",
          onAction: () => shell.openResource({ kind: "connections", serverId: failure.serverId }),
        },
      });
    } else {
      toasts.error(failure.summary, {
        description: failure.detail,
        action: {
          label: "Retry",
          onAction: () => {
            lastNotifiedPartialFailure = "";
            readList({ force: true });
          },
        },
      });
    }
  }

  let previousActiveScopeKey = "";
  $effect(() => {
    const scopeKey = pageScope.scopeKey;
    const everyProject = pageScope.aggregate;
    if (!open) return;
    untrack(() => {
      if (scopeKey && previousActiveScopeKey && scopeKey !== previousActiveScopeKey) {
        pullRequests.view.resetListView();
        reviewSelection.clear();
        beginScopeSwitch();
      }
      previousActiveScopeKey = scopeKey;
      if (!scopeKey && !everyProject) pullRequests.view.resetListView();
      if (scopeKey) shownScope();
      restoreReadingPosition();
    });
  });

  function beginScopeSwitch(): void {
    scopeSwitch = "starting";
    void tick().then(() => {
      scopeSwitch = activeScopeReading ? "reading" : "idle";
    });
  }

  $effect(() => {
    if (scopeSwitch === "reading" && !activeScopeReading) scopeSwitch = "idle";
  });

  function shownScope() {
    if (!pageScope.api || !pageScope.serverId) return null;
    const scope = store.get(pageScope.api, pageScope.serverId, pageScope.ctx());
    pullRequests.view.activeProjectKey = scope.key;
    return scope;
  }

  const listReadKey = $derived.by(() => {
    if (!open) return "";
    const scope = pageScope.aggregate ? pageScope.reachableKey : pageScope.scopeKey;
    return scope ? `${pageScope.pageKey ?? "all"}\n${scope}\n${fetchScope}\n${search.hostQuery}` : "";
  });
  $effect(() => {
    if (!listReadKey) return;
    untrack(() => {
      readList();
      loadViewers();
    });
  });

  const pageFill = new BoundedPageFill();
  $effect(() => {
    if (!listReadKey) return;
    const fill = pageFill.next(`${listReadKey}\n${prClientFilterKey(listView)}`, {
      rows: filtered.length,
      hasMore: hasMorePullRequests && !loadCapped,
      reading: activeScopeReading || loadingMorePullRequests || !hostAnswered,
    });
    if (fill) untrack(() => void loadMoreAll());
  });

  function readTargets(): ProjectPrs[] {
    if (!pageScope.aggregate) {
      const scope = shownScope();
      return scope ? [scope] : [];
    }
    return pageScope.projectTargets.map((project) => store.get(project.api, project.serverId, project.ctx));
  }

  function readList(read: PrListRead = {}): void {
    const scopes = readTargets();
    const readKey = listReadKey;
    void store
      .readPage(scopes, { ...listFilter }, {
        ...read,
        memoryKey: pageScope.aggregate ? (pageScope.pageKey ?? "all") : pageScope.scopeKey,
        targets: pageScope.aggregate ? pageScope.projectTargets : undefined,
      })
      .then(() => {
        if (open && pageScope.aggregate && readKey === listReadKey) notifyPartialFailure();
        for (const scope of read.changed ?? scopes) {
          void pullRequests.guides.loadListed(scope);
          loadListedLenses(scope);
        }
      })
      .catch(() => {});
  }

  function loadListedLenses(scope: ProjectPrs): void {
    const prs = scope.items.map((pr) => ({ ...pr.baseRepo, number: pr.number }));
    void reviewLensStore.loadPrRevisions(scope.hostApi, scope.serverId, scope.hostContext, prs);
  }

  function loadViewers(): void {
    for (const scope of readTargets()) {
      void scope
        .loadViewer()
        .then((viewer) => viewerLogins.set(hostKey(scope.serverId, scope.projectScope), viewer.login))
        .catch(() => {});
    }
  }

  function restoreReadingPosition() {
    void tick().then(() => {
      if (runtime.shouldSuppressFocus) return;
      const selectedRow = listEl?.querySelector<HTMLElement>(
        '[data-selected="true"]',
      );
      if (selectedRow) selectedRow.focus();
      else searchEl?.focus();
    });
  }

  async function applySavedView(filters: PrViewFilters) {
    if (filters.codebaseId) {
      if (!codebasesStore.codebaseOf(filters.codebaseId)) {
        toasts.error("The saved view’s codebase is unavailable.");
        return;
      }
      selectCodebase(filters.codebaseId);
    } else if (filters.project) {
      const option = pageScope.projectOptions.find((option) => option.serverId === filters.project!.hostId && option.projectKey === filters.project!.projectPath);
      if (!option?.available) { toasts.error('The saved view’s project is unavailable. Reconnect its host and retry.'); return; }
      selectProject(option);
    } else selectCodebase(null);
    await tick();
    pullRequests.view.hostFilterId = filters.hostId;
    applyPrView(pullRequests.view.listView, filters);
    searchEl?.focus();
  }
  function selectProject(option: ListProjectOption): void {
    if (!option.available) return;
    const codebaseId = codebaseIdFromScope(option.key);
    if (codebaseId) {
      selectCodebase(codebaseId);
      return;
    }
    pullRequests.view.hostFilterId = null;
    pullRequests.view.codebaseId = null;
    session.scopePageToProject(option.key);
    aggregateSelectedKey = null;
    aggregateOpenKey = null;
    void tick().then(() => searchEl?.focus());
  }

  function selectCodebase(codebaseId: string | null): void {
    if (codebaseId) pullRequests.view.hostFilterId = null;
    session.setProjectPageScope({ kind: "all" });
    pullRequests.view.codebaseId = codebaseId;
  }

  async function refreshList(): Promise<void> {
    const codebaseId = pageScope.codebaseId;
    if (codebaseId) {
      await codebasesStore.refreshMembers(codebaseId);
      if (!open || pageScope.codebaseId !== codebaseId) return;
    }
    readList({ force: true });
  }

  let observedPageScopeKey = "";
  $effect(() => {
    if (!open) return;
    const nextKey = pageScope.pageKey ?? "all";
    if (observedPageScopeKey === nextKey) return;
    observedPageScopeKey = nextKey;
    aggregateSelectedKey = null;
    aggregateOpenKey = null;
    unlistedOpen = null;
    reviewSelection.clear();
    if (!runtime.shouldSuppressFocus) void tick().then(() => searchEl?.focus());
  });

  function removeProject(option: ListProjectOption): void {
    void projectsStore.removeProject(option.key);
  }

  $effect(() => {
    if (!open) return;
    return untrack(() =>
      store.onListChanged((projects) => {
        const changed = readTargets().filter((scope) => projects.includes(scope));
        if (changed.length) readList({ changed });
      }),
    );
  });

  function selectPr(pr: PullRequest, tab?: PrReviewTab) {
    if (!workspace) {
      void localApi.openExternal(pr.url);
      return;
    }
    const key = keyOf(pr);
    if (pageScope.aggregate) {
      aggregateSelectedKey = key;
      aggregateOpenKey = key;
    } else {
      listView.selectedNumber = pr.number;
      listView.openNumber = pr.number;
    }
    pullRequests.view.tab = tab ?? "activity";
    const target = targetFor(pr);
    if (target && pullRequests.view.tab === "activity") {
      store.get(target.api, target.serverId, target.ctx).get(pr.number).prefetchActivity();
    }
  }

  function storedPullRequest(pr: PullRequest) {
    const owner = pageScope.aggregate ? qualified.byPr.get(pr) : undefined;
    const project = owner ? store.at(owner.serverId, owner.projectRoot) : shown;
    return project?.prFor(pr.number) ?? null;
  }

  async function openPullRequest(target: PrTarget, key: string, number: number, outsideList = false): Promise<void> {
    const listed = prByKey(key);
    if (listed) return selectPr(listed);
    const layer = store.get(target.api, target.serverId, target.ctx).get(number);
    const pr = await layer.loadDetail();
    if (!workspace) return void localApi.openExternal(pr.url);
    unlistedOpen = { key, pr, target };
    if (pageScope.aggregate) aggregateSelectedKey = aggregateOpenKey = key;
    else if (outsideList) listView.openNumber = null;
    else listView.selectedNumber = listView.openNumber = number;
    pullRequests.view.tab = "activity";
    layer.prefetchActivity();
  }

  async function openStackLayer(from: PullRequest, number: number) {
    const target = targetFor(from);
    const owner = pageScope.aggregate ? qualified.byPr.get(from) : undefined;
    if (!target) return;
    const key = owner ? qualifiedPrKey(owner.serverId, owner.projectRoot, number) : String(number);
    await openPullRequest(target, key, number).catch(() => toasts.error(`Couldn't open PR #${number}`));
  }

  async function openPrUrl(address: string): Promise<void> {
    const isReachable = (serverId: string) =>
      !isSolusApiId(serverId) && serversStore.readinessFor(serverId).readiness === "ready";
    const memberOptions = pageScope.projectTargets.flatMap((target) =>
      target.repositoryKey
        ? [{ key: target.repositoryKey, projectKey: target.projectRoot, serverId: target.serverId, available: true }]
        : [],
    );
    const { number, url, repository, project } = prUrlTarget(address, [...memberOptions, ...pageScope.projectOptions], isReachable);
    if (!workspace) return void localApi.openExternal(url);
    let target: PrTarget | null;
    let key: string;
    let outsideList = false;
    if (project && pageScope.aggregate) {
      target = {
        api: serverConnections.apiFor(project.serverId),
        serverId: project.serverId,
        ctx: pageScope.codebaseId
          ? repositoryContext(session.ctx, project.projectKey)
          : session.ctxForDirectory(project.projectKey),
      };
      key = qualifiedPrKey(project.serverId, project.projectKey, number);
    } else if (project && project.key === pageScope.pageKey) {
      target = pageScope.api && pageScope.serverId ? { api: pageScope.api, serverId: pageScope.serverId, ctx: pageScope.ctx() } : null;
      key = String(number);
    } else {
      const serverId = project?.serverId
        ?? [pageScope.serverId, pullRequests.view.hostFilterId, ...pageScope.projectTargets.map((target) => target.serverId)]
          .find((candidate): candidate is string => !!candidate && isReachable(candidate));
      target = serverId
        ? {
            api: serverConnections.apiFor(serverId),
            serverId,
            ctx: project ? session.ctxForDirectory(project.projectKey) : repositoryContext(session.ctx, repository),
          }
        : null;
      key = qualifiedPrKey(serverId ?? "", project?.projectKey ?? repository, number);
      outsideList = true;
    }
    if (!target) throw new Error("Connect a host to open this pull request.");
    try {
      await openPullRequest(target, key, number, outsideList);
    } catch (error) {
      throw new Error(`Couldn't open PR #${number}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const restPrefetch = new RestPrefetch<PullRequest>((pr) => {
    const target = targetFor(pr);
    if (target) void store.get(target.api, target.serverId, target.ctx).get(pr.number).loadDetail().catch(() => {});
  });
  onDestroy(() => restPrefetch.cancel());

  function highlightPr(pr: PullRequest) {
    if (pageScope.aggregate) aggregateSelectedKey = keyOf(pr);
    else listView.selectedNumber = pr.number;
    restPrefetch.rest(pr);
  }


  function clearReviewSelection() {
    reviewSelection.clear();
    requestInputFocus();
  }

  function openReviewMode() {
    const items = selected.length > 0 ? selected : listNavigationItems;
    if (items.length === 0 || !workspace) return;
    if (reviewSelection.spansProjects) {
      toasts.error("Select pull requests from one project to start a review", {
        description: "Review Mode reviews one repository's checkout at a time.",
      });
      return;
    }
    const target = targetFor(items[0]);
    if (!target) return;
    void workspace.prReview.openReviewMode(items, target.ctx, target.serverId);
  }

  const guideEligible = $derived(reviewSelection.guideEligible);
  const guidesInFlight = $derived(
    [...pullRequests.guides.status.values()].filter(
      (status) => status === "queued" || status === "generating",
    ).length,
  );

  function generateGuides() {
    if (!workspace) return;
    if (reviewSelection.spansProjects) {
      toasts.error("Select pull requests from one project to generate guides");
      return;
    }
    const target = guideEligible[0] ? targetFor(guideEligible[0]) : null;
    if (!target) return;
    const projectPath = target.ctx.session.projectPath ?? null;
    queueReviewGuides(pullRequests.guides, target, guideEligible.map((pr) => pr.number), () =>
      workspace.openPrs(projectPath),
    );
  }

  function clearFilters() {
    listView.query = "";
    clearPrFilters(listView);
    searchEl?.focus();
  }

  function clearMenuFilters() {
    pullRequests.view.hostFilterId = null;
    clearPrFilters(listView);
    if (!splitList) selectCodebase(null);
  }

  useScope("prs", { active: () => open });
  useKeybinding("prs.current-project", () => {
    if (session.scopePageToCurrentProject()) pullRequests.view.codebaseId = null;
  }, { enabled: () => open });
  useKeybinding("prs.close", () => close(), {
    enabled: () => open && !panelOpen,
  });
  function close() {
    workspace?.router.close("prs");
    requestInputFocus();
  }

  function onListKeydown(e: KeyboardEvent) {
    const rowAction = selectedPr ? prRowActionForKey(e, prRowActions(selectedPr)) : null;
    if (rowAction && selectedPr) {
      e.preventDefault();
      requestRowAction(selectedPr, rowAction);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const idx = selectedKey
        ? listNavigationItems.findIndex((p) => keyOf(p) === selectedKey)
        : -1;
      const next =
        e.key === "ArrowDown"
          ? Math.min(idx + 1, listNavigationItems.length - 1)
          : Math.max(idx - 1, 0);
      if (listNavigationItems[next]) highlightPr(listNavigationItems[next]);
    } else if (e.key === "Enter" && selectedPr) {
      e.preventDefault();
      selectPr(selectedPr);
    } else if ((e.key === "x" || e.key === "X") && selectedPr && workspace) {
      e.preventDefault();
      reviewSelection.toggle(selectedPr);
    }
  }

  async function loadMoreAll(): Promise<void> {
    const scopes = paginating.filter((scope) => scope.hasMore && !scope.loading && !scope.loadingMore);
    await store.loadMore(scopes);
    for (const scope of scopes) {
      void pullRequests.guides.loadListed(scope);
      loadListedLenses(scope);
    }
  }
</script>

<svelte:window
  onpointerdown={fold.pressStarted}
  onpointerup={fold.pressEnded}
  onpointercancel={fold.pressEnded}
/>

{#snippet pageActions()}
  {#if activeScopeReading && activeItems.length > 0 && !loadingMorePullRequests}
    <div role="status" aria-live="polite" class="sr-only">Updating pull requests</div>
  {/if}
  {#if selected.length > 0 && workspace}
    <PrReviewActions
      selectedCount={selected.length}
      guideEligibleCount={guideEligible.length}
      {guidesInFlight}
      onClear={clearReviewSelection}
      onGenerateGuides={generateGuides}
      onReview={openReviewMode}
    />
  {/if}
  <PrUrlInspector onOpen={openPrUrl} />
{/snippet}

{#snippet filterBar()}
  <PrListToolbar
    bind:query={listView.query}
    bind:searchEl
    bind:sortMode={listView.sortMode}
    sortOptions={SORT_OPTIONS}
    {filterGroups}
    projectFilter={splitList ? undefined : projectFilter}
    savedViews={splitList ? undefined : savedViews}
    projectFilterActive={!splitList && !!pageScope.pageKey}
    onClearFilters={clearMenuFilters}
    onSearchFocusChange={fold.searchFocusChanged}
  />
  {#if pullRequests.view.hostFilterId}<button type="button" class="rounded-md px-2 py-1 text-workspace-chrome hover:bg-muted" onclick={() => pullRequests.view.hostFilterId = null}>Host: {serversStore.servers.find((server) => server.id === pullRequests.view.hostFilterId)?.label ?? pullRequests.view.hostFilterId} · Clear</button>{/if}

{/snippet}

{#snippet projectFilter()}
  <ListProjectFilter
    projects={pageScope.scopeOptions}
    activeKey={pageScope.pageKey ?? ""}
    emptyLabel={pageScope.codebaseId ? "Codebase" : "No project"}
    onSelect={selectProject}
    onSelectAll={() => selectCodebase(null)}
    currentKey={session.currentProjectKey}
    onRemoveProject={workspace ? removeProject : undefined}
  />
{/snippet}

{#snippet savedViews()}
  <PrSavedViews filters={capturePrView(listView, pullRequests.view.hostFilterId, pageScope.serverId && pageScope.projectPath ? { hostId: pageScope.serverId, projectPath: pageScope.projectPath } : null, pageScope.codebaseId)} onApply={(filters) => void applySavedView(filters)} />
{/snippet}

{#snippet condensedCrumbs()}
  <PrCondensedCrumbs groups={crumbGroups} onSearch={fold.unfoldSearch} />
{/snippet}

{#if open}
  <div
    class="@container relative flex min-h-0 flex-1 overflow-hidden bg-card focus:outline-none"
    bind:clientWidth={pageWidth}
    role="dialog"
    aria-label="Pull Requests"
    tabindex="-1"
  >
    {#if showPageSkeleton}
      <PrsPageSkeleton />
    {:else}

    <div
      class="flex min-h-0 min-w-0 shrink-0 {splitList ? '' : 'w-full'}"
      style={splitList ? `width: ${pageWidth - panelWidth}px` : undefined}
    >
    <ListPage
      split={splitList}
      page="prs"
      title={splitList ? "Pull Requests" : undefined}
      onRefresh={refreshList}
      refreshing={activeRefreshing}
      syncedAt={synced.at}
      onClose={workspace ? close : undefined}
      actions={pageActions}
      filters={filterBar}
      toolbarFilters
      contentOwnsScroll
      chromeHead={splitList}
      wrapFilters
      {condensed}
      {condensedCrumbs}
      bind:contentHeight
    >
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div bind:this={listEl} onkeydown={onListKeydown} role="presentation" class="flex h-full min-h-0 flex-col">
        <div class="min-h-0 flex-1 overflow-hidden">
        <PrListStates
          allProjects={pageScope.allProjects}
          isCodebase={!!pageScope.codebaseId}
          codebaseUnavailable={pageScope.codebaseUnavailable}
          hasScope={!!pageScope.projectPath || !!pageScope.codebaseId}
          scopeError={shown?.error ?? null}
          scopeLabel={pageScope.projectLabel}
          serverId={pageScope.serverId}
          {projectsFailure}
          hasItems={activeItems.length > 0}
          narrowed={search.hostQuery !== "" || fetchScope !== "open"}
          loading={activeLoading}
          onRetry={refreshList}
          onShowAll={() => selectCodebase(null)}
        >
        {#if groups.length === 0 && !hostAnswered}
          <PrListLoading />
        {:else if groups.length === 0}
          <ListEmpty title="Nothing matches">
            Clear the filters or widen the search.
            {#snippet actions()}
              <button type="button" class={PAGE_SECONDARY_BTN} onclick={clearFilters}>
                Clear filters
              </button>
              {#if hasMorePullRequests && !loadCapped}
                <button type="button" class={PAGE_SECONDARY_BTN} onclick={loadMoreAll}>
                  Load more pull requests
                </button>
              {/if}
            {/snippet}
          </ListEmpty>
        {:else}
          <PrListBody
            items={virtualItems}
            height={contentHeight}
            split={splitList}
            activeKey={activeVirtualKey}
            bind:scrollTop={listView.scrollTop}
            {selectedKey}
            reviewSelection={reviewSelection.keys}
            canReview={!!workspace}
            hasMore={hasMorePullRequests}
            loadingMore={loadingMorePullRequests}
            {loadCapped}
            showRowActions={shiftHeld.isHeld}
            {prByKey}
            {isSectionOpen}
            onToggleSection={(key) => (listView.collapsedGroups[key] = isSectionOpen(key))}
            onSelect={(pr) => selectPr(pr)}
            onContextMenu={openPrContextMenu}
            onToggleReview={(pr) => reviewSelection.toggle(pr)}
            onRowAction={requestRowAction}
            {storedPullRequest}
            onOpenStackLayer={(pr, number) => void openStackLayer(pr, number)}
            onLoadMore={loadMoreAll}
            onRest={(pr) => restPrefetch.rest(pr)}
            onLeave={(pr) => restPrefetch.leave(pr)}
          />
        {/if}
        </PrListStates>
        </div>
      </div>
    </ListPage>
    </div>

    {#each openPanel ? [openPanel] : [] as panel}
      <div
        class="flex flex-col bg-background {panelFullScreen
          ? 'absolute inset-0 z-20'
          : 'absolute inset-y-0 right-0 z-10 min-w-0 shadow-[-1px_0_0_var(--hairline-strong)]'}"
        style={panelFullScreen ? undefined : `width: ${panelWidth}px`}
        out:fly={{ x: 14, duration: reduceMotion ? 0 : 200 }}
      >
        {#if !panelFullScreen}
          <DetailPanelResizeHandle
            width={panelWidth}
            maxWidth={maxPanelWidth}
            label="Resize pull request panel"
            onResize={(width) => (savedPanelWidth = clampDetailPanelWidth(width, pageWidth))}
            onCommit={(width) => saveDetailPanelWidth("prs", clampDetailPanelWidth(width, pageWidth))}
          />
        {/if}
        {#key panel.key}
        <PrDetailPanel
          number={panel.pr.number}
          api={panel.target.api}
          serverId={panel.target.serverId}
          ctx={panel.target.ctx}
          title={panel.pr.title}
          baseRepo={panel.pr.baseRepo}
          fullScreen={panelFullScreen}
          onToggleFullScreen={roomForSplit ? toggleFullScreen : undefined}
          onClose={closePanel}
          onOpenPullRequest={(number) => void openStackLayer(panel.pr, number)}
        />
        {/key}
      </div>
    {/each}

    {#if prContextMenu}
      {@const menuPr = prContextMenu.pr}
      <PrContextMenu
        x={prContextMenu.x}
        y={prContextMenu.y}
        pr={menuPr}
        onOpen={() => selectPr(menuPr)}
        onReview={() => selectPr(menuPr, "diff")}
        onOpenWeb={() => void localApi.openExternal(menuPr.url)}
        actions={prRowActions(menuPr)}
        onAction={(kind) => requestRowAction(menuPr, kind)}
        onClose={() => (prContextMenu = null)}
      />
    {/if}
    {#if mergePr}
      {@const merging = mergePr}
      <PrActionConfirm
        bind:open={mergeConfirmOpen}
        {...prMergeConfirmation(merging)}
        onConfirm={() => void runRowAction(merging, "merge")}
      />
    {/if}
    {/if}
  </div>
{/if}
