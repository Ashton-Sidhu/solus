<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { fly } from "svelte/transition";
  import { getWorkspaceContext, hosts, serversStore } from "../../../contexts";
  import { requestInputFocus } from "../../../lib/inputFocus";
  import { useKeybinding, useScope } from "../../../lib/keybindings/use-keybinding.svelte";
  import { Button } from "../../ui/button";
  import { ListPage, PageCrumbLine } from "../../ui/list-page";
  import DetailPanelResizeHandle from "../../ui/list-page/DetailPanelResizeHandle.svelte";
  import {
    canSplitDetailPanel,
    clampDetailPanelWidth,
    detailPanelWidth,
    readSavedDetailPanelWidth,
    saveDetailPanelWidth,
  } from "../../ui/list-page/detail-panel-width";
  import InsightsRail from "../InsightsRail.svelte";
  import TimeRangePicker from "../TimeRangePicker.svelte";
  import TurnList from "../TurnList.svelte";
  import VolumeChart from "../VolumeChart.svelte";
  import { formatRowCount, shortId } from "../lib/format";
  import { organizationHostChoices, organizationMemberChoices } from "../lib/organization-insights";
  import { railItemsFromTurns, type RailItem } from "../lib/rail";
  import { rangeHeading } from "../lib/time-range";
  import { turnPoints } from "../lib/volume";
  import { organizationInsightsStore as store } from "../organization-insights.store.svelte";
  import OrganizationTurnPanel from "./OrganizationTurnPanel.svelte";
  import ScopeMenu from "./ScopeMenu.svelte";

  /**
   * Insights in an organization's scope (docs/user/insights.md): the same page as
   * This machine — the histogram, the turn list, and a turn beside its rail — over
   * the organization's turns from Solus Cloud, as many as the person may see
   * (docs/insights-visibility.md). Its questions are fixed, so it has no query
   * console: the range sits where the console would, and the list adds the Member
   * filter and column.
   */
  interface Props {
    organizationId: string;
    /** With `traceId`, the turn open in the panel. */
    hostId: string | null;
    traceId: string | null;
  }

  let { organizationId, hostId, traceId }: Props = $props();

  const workspace = getWorkspaceContext();
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const open = $derived(workspace.router.at("insights"));
  const organizationName = $derived(store.nameOf(organizationId) ?? "Organization");
  const machineName = $derived(serversStore.servers.find((server) => server.id === hosts.runOn?.id)?.label ?? null);

  onMount(() => void store.loadOrganizations());

  // The route names the organization; another one is read from its default view.
  $effect(() => {
    const id = organizationId;
    untrack(() => void store.open(id));
  });

  const openTurn = $derived(hostId && traceId ? { hostId, traceId } : null);
  // An open turn reads its spans; a turn read once is kept.
  $effect(() => {
    const turn = openTurn;
    if (turn) untrack(() => void store.readTrace(turn.hostId, turn.traceId));
  });

  const rows = $derived(store.page?.rows ?? []);
  const summary = $derived(store.summary);
  const panelOpen = $derived(openTurn !== null);

  const resultNote = $derived(
    store.status === "loading"
      ? "Loading…"
      : summary
        ? `${formatRowCount(summary.totalRows)}${store.status === "offline" || store.status === "error" ? " · the last turns read" : ""}`
        : "",
  );
  const emptyHint = $derived(
    store.selection
      ? "The selected window is empty — clear it or widen the range."
      : store.search
        ? "Clear or change the search."
        : store.statusFilter || store.hostId || store.userId
          ? "Loosen the filters."
          : "No turns you can see in this window.",
  );

  // ── The split, as on This machine ──
  let pageWidth = $state(0);
  let panelFullScreenChoice = $state(false);
  const roomForSplit = $derived(canSplitDetailPanel(pageWidth));
  let savedPanelWidth = $state(readSavedDetailPanelWidth("insights"));
  const panelWidth = $derived(detailPanelWidth("insights", savedPanelWidth, pageWidth));
  const maxPanelWidth = $derived(clampDetailPanelWidth(Number.POSITIVE_INFINITY, pageWidth));
  const panelFullScreen = $derived(panelOpen && (panelFullScreenChoice || !roomForSplit));
  const splitList = $derived(panelOpen && !panelFullScreen);

  // A turn's session is on the host that ran it, which this page does not open.
  const railItems = $derived(railItemsFromTurns(rows).map((item) => ({ ...item, sessionId: null })));
  const railIndex = $derived(openTurn ? rows.findIndex((row) => row.hostId === openTurn.hostId && row.traceId === openTurn.traceId) : -1);
  let railScrollTop = $state(0);
  let grouped = $state(false);

  function openRow(hostIdOfTurn: string, traceIdOfTurn: string): void {
    workspace.openOrganizationInsightsTurn(organizationId, hostIdOfTurn, traceIdOfTurn);
  }

  function openRailItem(item: RailItem): void {
    const row = rows.find((candidate) => candidate.traceId === item.traceId);
    if (row) openRow(row.hostId, row.traceId);
  }

  function stepPanel(delta: number): void {
    if (railIndex === -1 || rows.length === 0) return;
    const next = rows[(railIndex + delta + rows.length) % rows.length];
    if (next) openRow(next.hostId, next.traceId);
  }

  function closePanel(): void {
    panelFullScreenChoice = false;
    workspace.openOrganizationInsights(organizationId);
  }

  function closePage(): void {
    workspace.router.close("insights");
    requestInputFocus();
  }

  useScope("insights", { active: () => open });
  // Esc walks back one step: full screen to the split, the split to the list, the list closes the page.
  useKeybinding(
    "insights.close",
    () => {
      if (panelOpen) {
        if (panelFullScreenChoice && roomForSplit) panelFullScreenChoice = false;
        else closePanel();
        return;
      }
      closePage();
    },
    { enabled: () => open },
  );
  useKeybinding("insights.refresh", () => void store.refresh(), { enabled: () => open });
</script>

{#snippet scopeMenu()}
  <ScopeMenu
    organizations={store.organizations ?? []}
    currentOrganizationId={organizationId}
    {machineName}
    onMachine={() => workspace.openInsights()}
    onOrganization={(id) => workspace.openOrganizationInsights(id)}
  />
{/snippet}

<div
  class="@container relative flex h-full w-full flex-col overflow-hidden bg-background text-insights-chrome text-foreground"
  style="--insights-list-width: {pageWidth - panelWidth}px"
  bind:clientWidth={pageWidth}
>
  {#if !panelOpen}
    <div class="mx-auto w-full max-w-[72rem] shrink-0 px-8 @min-[90rem]:max-w-[82rem] @min-[110rem]:max-w-[94rem] @max-[44rem]:px-5 @max-[34rem]:px-4">
      <header
        class="workspace-titlebar box-content flex h-[31px] shrink-0 items-center pt-[42px] pb-[13px] pointer-coarse:h-9 @max-[30rem]/pane:h-11! @max-[30rem]/pane:pb-2.5!"
      >
        <PageCrumbLine page="insights" trailingCrumb={organizationName} actions={scopeMenu} onClose={closePage} />
      </header>
    </div>
  {/if}

  <div class="relative flex min-h-0 flex-1 flex-col">
    <div
      class="mx-auto flex min-h-0 w-full max-w-[72rem] flex-1 flex-col gap-3 px-8 pb-4.5 @min-[90rem]:max-w-[82rem] @min-[110rem]:max-w-[94rem] @max-[44rem]:px-5 @max-[34rem]:px-4 {splitList
        ? 'hidden'
        : ''}"
      inert={panelFullScreen}
    >
      <div class="flex shrink-0 flex-wrap items-center gap-3">
        <TimeRangePicker range={store.range} onRangeChange={(range) => void store.setRange(range)} />
        <span class="text-insights-chrome text-muted-foreground" aria-live="polite">{resultNote}</span>
      </div>

      {#if store.status === "signed-out" || store.status === "forbidden"}
        <p class="py-16 text-center text-insights-chrome text-muted-foreground" role="alert">{store.errorMessage}</p>
      {:else if !summary && (store.status === "offline" || store.status === "error")}
        <div class="flex flex-col items-center gap-3 py-16" role="alert">
          <p class="text-insights-chrome text-muted-foreground">{store.errorMessage}</p>
          <Button variant="outline" size="sm" onclick={() => void store.refresh()}>Try again</Button>
        </div>
      {:else}
        {#if store.status === "offline" || store.status === "error"}
          <p
            class="shrink-0 rounded-lg px-3 py-2 text-insights-chrome leading-relaxed"
            style="background:color-mix(in oklch, var(--failure) 8%, transparent);color:var(--failure)"
            role="alert"
          >
            {store.errorMessage}
          </p>
        {/if}
        <VolumeChart
          points={turnPoints(rows)}
          aggregateBuckets={summary?.volume}
          aggregateStats={summary?.stats}
          heading={rangeHeading(store.range, "Turns")}
          countLabel="Turns"
          from={store.window.from}
          to={store.window.to}
          selection={store.selection}
          onSelectionChange={(next) => void store.setSelection(next)}
        />
        <TurnList
          {rows}
          sort={store.sort}
          onSortChange={(next) => void store.setSort(next)}
          statusFilter={store.statusFilter}
          onStatusFilterChange={(next) => void store.setStatusFilter(next)}
          {grouped}
          onGroupedChange={(next) => (grouped = next)}
          selectedTraceId={openTurn?.traceId ?? null}
          onOpenTurn={(row) => row.hostId && openRow(row.hostId, row.traceId)}
          {emptyHint}
          totalRows={summary?.totalRows ?? 0}
          pageIndex={store.pageIndex}
          pageSize={store.pageSize}
          onPageChange={(next) => void store.setPage(next)}
          onPageSizeChange={(next) => void store.setPageSize(next)}
          rowsLoading={store.pageLoading}
          fullStatusCounts={summary?.statusCounts}
          fullP95DurationMs={summary?.stats.p95DurationMs}
          search={store.search}
          onSearchChange={(next) => store.setSearch(next)}
          hostLabel={(row) => row.hostname ?? (row.hostId ? shortId(row.hostId) : "Unknown host")}
          showUser
          hostChoices={organizationHostChoices(summary)}
          hostFilter={store.hostId ?? undefined}
          onHostFilterChange={(next) => void store.setHost(next ?? null)}
          userChoices={organizationMemberChoices(summary)}
          userFilter={store.userId}
          onUserFilterChange={(next) => void store.setMember(next ?? null)}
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
          onRefresh={() => void store.refresh()}
          refreshing={store.status === "loading"}
          onClose={closePage}
        >
          <InsightsRail
            items={railItems}
            heading="Turns"
            selectedIndex={railIndex}
            onOpenItem={openRailItem}
            onOpenSession={() => {}}
            {emptyHint}
            bind:scrollTop={railScrollTop}
          />
        </ListPage>
      </div>
    {/if}

    {#if openTurn}
      <div
        class="flex flex-col bg-background {panelFullScreen
          ? 'absolute inset-0 z-20'
          : 'absolute inset-y-0 right-0 left-(--insights-list-width) z-10 min-w-0 shadow-[-1px_0_0_var(--hairline-strong)]'}"
        transition:fly={{ x: 14, duration: reduceMotion ? 0 : 200 }}
      >
        {#if !panelFullScreen}
          <DetailPanelResizeHandle
            width={panelWidth}
            maxWidth={maxPanelWidth}
            label="Resize the Insights panel"
            onResize={(width) => (savedPanelWidth = clampDetailPanelWidth(width, pageWidth))}
            onCommit={(width) => saveDetailPanelWidth("insights", clampDetailPanelWidth(width, pageWidth))}
          />
        {/if}
        <OrganizationTurnPanel
          traceId={openTurn.traceId}
          read={store.traceFor(openTurn.hostId, openTurn.traceId)}
          {rows}
          fullScreen={panelFullScreen}
          onToggleFullScreen={roomForSplit ? () => (panelFullScreenChoice = !panelFullScreenChoice) : undefined}
          listLabel="Turns"
          onClose={closePanel}
          onOpenTurn={(next) => openRow(openTurn.hostId, next)}
          position={railIndex + 1}
          total={rows.length}
          onStep={stepPanel}
        />
      </div>
    {/if}
  </div>
</div>
