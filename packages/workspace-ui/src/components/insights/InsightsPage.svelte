<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { prefersReducedMotion } from "svelte/motion";
  import { fly } from "svelte/transition";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { getWorkspaceContext, runtime, serversStore, type InsightsView } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { useKeybinding, useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { toasts } from "../../lib/toasts";
  import { hostRowForId } from "../servers/lib/host-row";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import { ListPage, PageCrumbLine } from "../ui/list-page";
  import DetailPanelResizeHandle from "../ui/list-page/DetailPanelResizeHandle.svelte";
  import {
    canSplitDetailPanel,
    clampDetailPanelWidth,
    detailPanelWidth,
    readSavedDetailPanelWidth,
    saveDetailPanelWidth,
  } from "../ui/list-page/detail-panel-width";
  import { FoldingToolbar } from "../ui/list-page/folding-toolbar.svelte";
  import { costInsightsStore } from "./cost-insights.store.svelte";
  import CostView from "./CostView.svelte";
  import { insightsStore as store } from "./insights.store.svelte";
  import InsightsCondensedCrumbs from "./InsightsCondensedCrumbs.svelte";
  import InsightsQuery from "./InsightsQuery.svelte";
  import InsightsRail from "./InsightsRail.svelte";
  import InsightsRailToolbar from "./InsightsRailToolbar.svelte";
  import InsightsScopeMenu from "./InsightsScopeMenu.svelte";
  import InsightsTabs from "./InsightsTabs.svelte";
  import { displayHostChoices } from "./lib/display-host-choices";
  import { organizationHostChoices } from "./lib/organization-insights";
  import { railIndexOf, type RailItem } from "./lib/rail";
  import { lastCompleteTurn } from "./lib/session-summary";
  import type { TimeRange } from "./lib/time-range";
  import { turnHostChoices, turnHostLabel, turnHostServerId } from "./lib/turn-hosts";
  import { countByStatus } from "./lib/turn-rows";
  import { organizationInsightsStore as organization } from "./organization-insights.store.svelte";
  import PeriodChip from "./PeriodChip.svelte";
  import TimeRangePicker from "./TimeRangePicker.svelte";
  import { TurnListing } from "./turn-listing.svelte";
  import TurnGraph from "./TurnGraph.svelte";
  import TurnsView from "./TurnsView.svelte";
  import ToolsView from "./ToolsView.svelte";
  import { toolsInsightsStore } from "./tools-insights.store.svelte";
  import TurnPage from "./turn/TurnPage.svelte";
  import TurnSkeleton from "./turn/TurnSkeleton.svelte";

  let { params, paneId }: RouteSurfaceProps<"insights"> = $props();

  const PLACEHOLDERS = {
    turns: "Which sessions were slowest after 21:00?",
    tools: "Which commands fail the most?",
    cost: "Which project cost the most this week?",
  } satisfies Record<InsightsView | "turns", string>;

  const workspace = getWorkspaceContext();
  const listing = new TurnListing(() => params.organizationId ?? null);

  const open = $derived(workspace.router.at("insights"));
  const serverId = $derived.by(() => {
    void serversStore.activeServerId;
    void serversStore.executionServers.map((server) => server.readiness);
    return serverConnections.runOnHostId();
  });
  const machineName = $derived(serversStore.servers.find((server) => server.id === serverId)?.label ?? "This machine");
  const organizationId = $derived(params.organizationId ?? null);
  const isOrganization = $derived(organizationId !== null);

  const hostLabel = (turn: { hostId: string | null; hostname: string | null }): string => turnHostLabel(turn, serversStore.servers, store.serverId);
  const hostRow = (hostId: string | null, label: string) =>
    hostRowForId(hostId === null ? store.serverId : turnHostServerId(hostId, serversStore.servers), label, serversStore);
  const hostChoices = $derived(
    isOrganization
      ? organizationHostChoices(organization.summary, hostRow)
      : turnHostChoices(store.turnListingSummary?.hosts ?? [], (host) => hostRow(host.hostId, hostLabel(host))),
  );
  const visibleHostChoices = $derived(displayHostChoices(hostChoices, store.serverId));
  const hostFilter = $derived(isOrganization ? (organization.hostId ?? undefined) : store.turnHost);

  const openTraceId = $derived(params.traceId ?? null);
  const openSpanId = $derived(params.spanId ?? null);
  const openSessionId = $derived(params.sessionId ?? null);
  const turnOpen = $derived(openTraceId !== null || openSessionId !== null);
  let viewBehindTurn = $state<InsightsView | "turns">("turns");
  const view = $derived(isOrganization ? "turns" : turnOpen ? viewBehindTurn : (params.view ?? "turns"));

  let schemaRevision = $state(0);
  let loaded = $state(false);
  let query = $state<ReturnType<typeof InsightsQuery> | null>(null);
  let turnPage = $state<ReturnType<typeof TurnPage> | null>(null);

  $effect(() => {
    if (open) untrack(() => void organization.loadOrganizations());
  });
  $effect(() => {
    const id = organizationId;
    if (id && open) untrack(() => void organization.open(id));
  });
  $effect(() => {
    const host = params.hostId;
    const trace = params.traceId;
    if (organizationId && host && trace) untrack(() => void organization.readTrace(host, trace));
  });

  $effect(() => {
    store.useHost(serverId);
  });
  $effect(() => {
    if (!open || loaded || isOrganization) return;
    loaded = true;
    if (!turnOpen && !runtime.shouldSuppressFocus) void tick().then(() => query?.focus());
    void store.load().then(() => (schemaRevision += 1));
    void store.loadTurnFlags();
  });
  $effect(() => {
    if (!open) loaded = false;
  });
  $effect(() => {
    if (!open || isOrganization) return;
    return store.watchTurns();
  });
  onDestroy(() => {
    if (!workspace.router.at("insights")) store.reset();
  });

  $effect(() => {
    const sessionId = openSessionId;
    if (sessionId) untrack(() => void openLastCompleteTurn(sessionId));
  });

  async function openLastCompleteTurn(sessionId: string): Promise<void> {
    const session = await store.readSessionSummary(sessionId);
    if (params.sessionId !== sessionId) return;
    const turn = session ? lastCompleteTurn(session) : null;
    if (turn) {
      workspace.replaceWithInsightsTurn(turn.traceId);
      return;
    }
    toasts.error("No turns recorded for this session");
    closeTurn();
  }

  let pageWidth = $state(0);
  let showsListBeside = $state(false);
  let savedPanelWidth = $state(readSavedDetailPanelWidth("insights"));
  const roomForSplit = $derived(canSplitDetailPanel(pageWidth) && view === "turns");
  const panelWidth = $derived(detailPanelWidth("insights", savedPanelWidth, pageWidth));
  const maxPanelWidth = $derived(clampDetailPanelWidth(Number.POSITIVE_INFINITY, pageWidth));
  const turnIsFullScreen = $derived(turnOpen && !(showsListBeside && roomForSplit));
  const splitList = $derived(turnOpen && !turnIsFullScreen);

  let railScrollTop = $state(0);
  let railSearchEl = $state<HTMLInputElement | null>(null);
  const railFold = new FoldingToolbar(
    () => railScrollTop,
    () => !!listing.search,
    () => railSearchEl,
  );
  const railIndex = $derived(view === "turns" ? railIndexOf(listing.railItems, openTraceId, openSpanId) : -1);
  const backLabel = $derived(view === "tools" ? "Tools" : view === "cost" ? "Cost" : listing.label);

  const organizationTurn = $derived.by(() => {
    const id = organizationId;
    const host = params.hostId;
    const trace = params.traceId;
    if (!id || !host || !trace) return null;
    return {
      read: organization.traceFor(host, trace),
      rows: listing.rows,
      onOpenTurn: (traceId: string) => workspace.openOrganizationInsightsTurn(id, host, traceId),
      onOpenSpan: (spanId: string | null) => workspace.replaceWithOrganizationInsightsTurn(id, host, trace, spanId ?? undefined),
    };
  });

  function openTurn(traceId: string, spanId?: string | null): void {
    viewBehindTurn = view;
    const row = organizationId ? listing.rows.find((candidate) => candidate.traceId === traceId) : null;
    if (organizationId && row?.hostId) workspace.openOrganizationInsightsTurn(organizationId, row.hostId, traceId);
    else workspace.openInsightsTurn(traceId, spanId ?? undefined);
  }

  function stepTurn(delta: number): void {
    const items = listing.railItems;
    if (railIndex === -1 || items.length === 0) return;
    const next: RailItem = items[(railIndex + delta + items.length) % items.length];
    openTurn(next.traceId, next.spanId);
  }

  function showView(next: InsightsView | "turns"): void {
    if (next === "turns") workspace.openInsights();
    else workspace.openInsightsView(next);
  }

  function showCostliestTurns(): void {
    listing.setSort({ key: "costUsd", dir: "desc" });
    showView("turns");
  }

  function closeTurn(): void {
    if (organizationId) workspace.openOrganizationInsights(organizationId);
    else showView(viewBehindTurn);
  }

  function closePage(): void {
    workspace.router.close("insights");
    requestInputFocus();
  }

  function changeRange(range: TimeRange): void {
    listing.setRange(range);
  }

  async function openSession(sessionId: string): Promise<void> {
    const pulledHostId = store.volumeRows.find((row) => row.sessionId === sessionId)?.hostId ?? null;
    const sessionServerId = pulledHostId ? turnHostServerId(pulledHostId, serversStore.servers) : serverId;
    if (!sessionServerId) {
      toasts.error("That session ran on a host this client is not connected to");
      return;
    }
    const tabId = await workspace.revealSession(sessionId, sessionServerId);
    if (!tabId) toasts.error("That session is no longer on its host");
  }

  const canQuery = () => open && !isOrganization && !(store.asked !== null && store.running);
  useScope("insights", { active: () => open });
  useKeybinding(
    "insights.close",
    () => {
      if (query?.closeTopLayer()) return;
      if (turnOpen) {
        if (!turnPage?.closeTopLayer()) closeTurn();
      } else if (view === "turns" && listing.selection) {
        listing.setSelection(null);
      } else {
        closePage();
      }
    },
    { enabled: () => open },
  );
  useKeybinding("insights.natural-language", () => { store.form = "nl"; void tick().then(() => query?.focus()); }, { enabled: canQuery });
  useKeybinding("insights.sql", () => { store.form = "sql"; void tick().then(() => query?.focus()); }, { enabled: canQuery });
  useKeybinding("insights.refresh", refreshView, { enabled: canRefresh });
  useKeybinding("insights.schema", () => query?.toggleSchema(), { enabled: () => open && !isOrganization });

  function refreshView(): void {
    if (view === "tools") void toolsInsightsStore.refresh();
    else if (view === "cost") void costInsightsStore.refresh();
    else listing.refresh();
  }

  function canRefresh(): boolean {
    return open && !(store.asked !== null && store.running);
  }
</script>

<svelte:window onpointerdown={railFold.pressStarted} onpointerup={railFold.pressEnded} onpointercancel={railFold.pressEnded} />

{#snippet railCrumbs()}
  <InsightsCondensedCrumbs
    sort={listing.sort}
    onSortChange={(sort) => listing.setSort(sort)}
    statusFilter={listing.statusFilter}
    onStatusFilterChange={(status) => listing.setStatusFilter(status)}
    onSearch={railFold.unfoldSearch}
  />
{/snippet}

{#snippet railFilters()}
  <InsightsRailToolbar
    bind:searchEl={railSearchEl}
    onSearchFocusChange={railFold.searchFocusChanged}
    search={listing.search}
    onSearchChange={(search) => listing.setSearch(search)}
    sort={listing.sort}
    onSortChange={(sort) => listing.setSort(sort)}
    statusFilter={listing.statusFilter}
    onStatusFilterChange={(status) => listing.setStatusFilter(status)}
    counts={listing.statusCounts ?? countByStatus(listing.visibleRows)}
    hostChoices={listing.isPaged ? visibleHostChoices : []}
    {hostFilter}
    onHostFilterChange={(hostId) => listing.setHost(hostId)}
  />
{/snippet}

{#snippet scope()}
  {#if isOrganization}
    <TimeRangePicker range={listing.range} onRangeChange={changeRange} />
  {/if}
  <InsightsScopeMenu
    organizations={organization.organizations ?? []}
    currentOrganizationId={organizationId}
    {machineName}
    isOnlyMachine={serversStore.servers.length < 2}
    onMachine={() => workspace.openInsights()}
    onOrganization={(id) => workspace.openOrganizationInsights(id)}
  />
{/snippet}

<div
  class="@container relative flex h-full w-full flex-col overflow-hidden bg-background text-insights-chrome text-foreground"
  style="--insights-list-width: {pageWidth - panelWidth}px"
  bind:clientWidth={pageWidth}
>
  {#if !splitList}
    <div class="mx-auto w-full max-w-[72rem] shrink-0 px-8 @min-[90rem]:max-w-[82rem] @min-[110rem]:max-w-[94rem] @max-[44rem]:px-5 @max-[34rem]:px-4" inert={turnIsFullScreen}>
      <header class="workspace-titlebar box-content flex h-[31px] shrink-0 items-center pt-[42px] {isOrganization ? "pb-5" : "pb-2"} pointer-coarse:h-9 @max-[30rem]/pane:h-11! @max-[30rem]/pane:pb-2.5!">
        <PageCrumbLine page="insights" actions={scope} onClose={closePage} />
      </header>
      {#if !isOrganization}
        <div class="pb-5 @max-[34rem]:pb-3.5"><InsightsTabs {view} onChange={showView} range={listing.range} onRangeChange={changeRange} /></div>
      {/if}
    </div>
  {/if}

  <div class="flex min-h-0 flex-1 flex-col">
    <div
      class="mx-auto flex min-h-0 w-full max-w-[72rem] flex-1 flex-col gap-5 px-8 pb-4.5 @min-[90rem]:max-w-[82rem] @min-[110rem]:max-w-[94rem] @max-[44rem]:px-5 @max-[34rem]:gap-3.5 @max-[34rem]:px-4 {splitList
        ? 'hidden'
        : ''}"
      inert={turnIsFullScreen}
    >
      {#if !isOrganization}
        <InsightsQuery
          bind:this={query}
          range={listing.range}
          placeholder={PLACEHOLDERS[view]}
          {schemaRevision}
          onRun={() => view !== "turns" && showView("turns")}
        />
      {/if}
      {#if view === "tools"}
        <ToolsView {serverId} range={listing.range} onOpenTurn={openTurn} />
      {:else if view === "cost"}
        <CostView {serverId} range={listing.range} onOpenTurn={openTurn} onShowCostliest={showCostliestTurns} />
      {:else}
        <TurnsView
          {listing}
          selectedTraceId={openTraceId}
          hostChoices={listing.isPaged ? visibleHostChoices : []}
          hostFilterLabel={hostChoices.find((choice) => choice.hostId === hostFilter)?.label}
          {hostLabel}
          chartId="query-chart-{paneId}"
          onOpenTurn={openTurn}
          onOpenSession={(sessionId) => void openSession(sessionId)}
          onAskAgain={() => query?.askAgain()}
          onWriteSql={() => query?.writeSql()}
        />
      {/if}
    </div>

    {#if splitList}
      <div class="flex min-h-0 w-(--insights-list-width) flex-1 flex-col">
        <ListPage
          split
          chromeHead
          contentOwnsScroll
          page="insights"
          onRefresh={() => listing.refresh()}
          refreshing={isOrganization ? organization.status === "loading" : store.running}
          onClose={closePage}
          filters={listing.listsTurns ? railFilters : undefined}
          toolbarFilters
          wrapFilters
          condensed={listing.listsTurns && railFold.condensed}
          condensedCrumbs={railCrumbs}
        >
          {#if listing.hasGraph}
            <div class="flex shrink-0 flex-col items-start gap-3 pb-3">
              {#if listing.selection}
                <PeriodChip period={listing.selection} onClear={() => listing.setSelection(null)} />
              {/if}
              <div class="w-full min-w-0"><TurnGraph
                graph={listing.graph}
                periodGraph={listing.periodGraph}
                measure={listing.listsTurns ? listing.graphMeasure : "duration"}
                domain={listing.domain}
                selection={listing.selection}
                onSelectionChange={(period) => listing.setSelection(period)}
                pointedKey={openTraceId}
                onPointedChange={(key) => (listing.pointedKey = key)}
                onOpenPoint={(point) => openTurn(point.traceId, point.spanId)}
                label="{listing.label} over time"
                heightClass="h-36"
              /></div>
            </div>
          {/if}
          <InsightsRail
            items={listing.railItems}
            heading={listing.label}
            selectedIndex={railIndex}
            onOpenItem={(item) => openTurn(item.traceId, item.spanId)}
            onOpenSession={(sessionId) => void openSession(sessionId)}
            flags={isOrganization ? undefined : store.turnFlags}
            emptyHint="Change the search, the status, or the period."
            bind:scrollTop={railScrollTop}
          />
        </ListPage>
      </div>
    {/if}

    {#if turnOpen}
      <div
        class="flex flex-col bg-background {turnIsFullScreen
          ? 'absolute inset-0 z-20'
          : 'absolute inset-y-0 right-0 left-(--insights-list-width) z-10 min-w-0 shadow-[-1px_0_0_var(--hairline-strong)]'}"
        transition:fly={{ x: 14, duration: prefersReducedMotion.current ? 0 : 200 }}
      >
        {#if !turnIsFullScreen}
          <DetailPanelResizeHandle
            width={panelWidth}
            maxWidth={maxPanelWidth}
            label="Resize the Insights panel"
            onResize={(width) => (savedPanelWidth = clampDetailPanelWidth(width, pageWidth))}
            onCommit={(width) => saveDetailPanelWidth("insights", clampDetailPanelWidth(width, pageWidth))}
          />
        {/if}
        {#if openTraceId}
          <TurnPage
            bind:this={turnPage}
            {paneId}
            traceId={openTraceId}
            spanId={openSpanId}
            fullScreen={turnIsFullScreen}
            onToggleList={roomForSplit ? () => (showsListBeside = !showsListBeside) : undefined}
            listLabel={backLabel}
            onClose={closeTurn}
            position={railIndex + 1}
            total={listing.railItems.length}
            onStep={stepTurn}
            organization={organizationTurn}
          />
        {:else}
          <div class="px-8 pt-16 @max-[34rem]:px-4"><TurnSkeleton /></div>
        {/if}
      </div>
    {/if}
  </div>
</div>
