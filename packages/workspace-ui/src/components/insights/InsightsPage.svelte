<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { cubicOut } from "svelte/easing";
  import { fade, fly } from "svelte/transition";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { getWorkspaceContext, runtime, serversStore } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import {
    useKeybinding,
    useScope,
  } from "../../lib/keybindings/use-keybinding.svelte";
  import { toasts } from "../../lib/toasts";
  import type {
    MetricsTurnSortField,
    SavedMetricsQuery,
  } from "@solus/contracts/observability-types";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import { ListPage, PageCrumbLine } from "../ui/list-page";
  import DetailPanelResizeHandle from "../ui/list-page/DetailPanelResizeHandle.svelte";
  import { FoldingToolbar } from "../ui/list-page/folding-toolbar.svelte";
  import {
    canSplitDetailPanel,
    clampDetailPanelWidth,
    detailPanelWidth,
    readSavedDetailPanelWidth,
    saveDetailPanelWidth,
  } from "../ui/list-page/detail-panel-width";
  import { waitingNote } from "./lib/answer-status";
  import { formatDuration, formatRowCount } from "./lib/format";
  import { presetsFor, type InsightsPreset } from "./lib/insights-queries";
  import { rangeHeading, type TimeRange } from "./lib/time-range";
  import type { SqlEditorSources } from "./lib/sql-editor-extensions";
  import {
    eventPoints,
    eventsWithinSelection,
    resultRendering,
    type ResultRendering,
    toEventTable,
  } from "./lib/result-shape";
  import { labelForKind } from "./lib/span-palette";
  import {
    railIndexOf,
    railItemsFromEvents,
    railItemsFromTurns,
    type RailItem,
  } from "./lib/rail";
  import {
    countByStatus,
    searchTurns,
    sortTurns,
    toTurnRows,
    withStatus,
    type TurnRow,
    type TurnSort,
    type TurnSortKey,
    type TurnStatusFilter,
  } from "./lib/turn-rows";
  import {
    turnPoints,
    volumeWindow,
    withinSelection,
    type TimeSelection,
  } from "./lib/volume";
  import { insightsStore, type QueryForm, type QueryRunRecord } from "./insights.store.svelte";
  import { organizationInsightsStore as organization } from "./organization-insights.store.svelte";
  import InsightsScopeMenu from "./InsightsScopeMenu.svelte";
  import {
    ORGANIZATION_QUESTIONS,
    organizationHostChoices,
    organizationMemberChoices,
  } from "./lib/organization-insights";
  import EventList from "./EventList.svelte";
  import InsightsRail from "./InsightsRail.svelte";
  import InsightsRailToolbar from "./InsightsRailToolbar.svelte";
  import InsightsCondensedCrumbs from "./InsightsCondensedCrumbs.svelte";
  import InsightsResultSkeleton from "./InsightsResultSkeleton.svelte";
  import QueryConsole from "./QueryConsole.svelte";
  import AwaitedResult from "./AwaitedResult.svelte";
  import QuestionBar from "./QuestionBar.svelte";
  import QuestionFailure from "./QuestionFailure.svelte";
  import ResultTable from "./ResultTable.svelte";
  import SaveQueryDialog from "./SaveQueryDialog.svelte";
  import SchemaSheet from "./SchemaSheet.svelte";
  import QueryResultChart from "./QueryResultChart.svelte";
  import TurnDetailPanel from "./TurnDetailPanel.svelte";
  import TurnDetailSkeleton from "./TurnDetailSkeleton.svelte";
  import { lastCompleteTurn } from "./lib/session-summary";
  import TurnList from "./TurnList.svelte";
  import VolumeChart from "./VolumeChart.svelte";
  import { displayHostChoices } from "./lib/display-host-choices";
  import { turnHostChoices, turnHostLabel, turnHostServerId } from "./lib/turn-hosts";
  import { hostRowForId } from "../servers/lib/host-row";

  let { params, paneId }: RouteSurfaceProps<"insights"> = $props();

  const workspace = getWorkspaceContext();
  const pane = paneActions(() => paneId);
  const store = insightsStore;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const open = $derived(workspace.router.at("insights"));
  const serverId = $derived.by(() => {
    void serversStore.activeServerId;
    void serversStore.executionServers.map((server) => server.readiness);
    return serverConnections.runOnHostId();
  });
  const hostLabel = (turn: { hostId: string | null; hostname: string | null }): string =>
    turnHostLabel(turn, serversStore.servers, store.serverId);
  const machineName = $derived(serversStore.servers.find((server) => server.id === serverId)?.label ?? "This machine");

  const organizationId = $derived(params.organizationId ?? null);
  const isOrganization = $derived(organizationId !== null);
  const listingSummary = $derived(isOrganization ? organization.summary : store.turnListingSummary);
  const hostRow = (hostId: string | null, label: string) =>
    hostRowForId(hostId === null ? store.serverId : turnHostServerId(hostId, serversStore.servers), label, serversStore);
  const hostChoices = $derived(
    isOrganization
      ? organizationHostChoices(organization.summary, hostRow)
      : turnHostChoices(store.turnListingSummary?.hosts ?? [], (host) => hostRow(host.hostId, hostLabel(host))),
  );
  const visibleHostChoices = $derived(displayHostChoices(hostChoices, store.serverId));
  const range = $derived(isOrganization ? organization.range : store.range);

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

  let machineSelection = $state<TimeSelection | null>(null);
  const selection = $derived(isOrganization ? organization.selection : machineSelection);
  let measure = $state<string | undefined>(undefined);
  let machineStatusFilter = $state<TurnStatusFilter | null>(null);
  const statusFilter = $derived(isOrganization ? organization.statusFilter : machineStatusFilter);
  let grouped = $state(false);
  let machineSort = $state<TurnSort>({ key: "startedAt", dir: "desc" });
  const sort = $derived(isOrganization ? organization.sort : machineSort);
  let schemaRevision = $state(0);
  let loaded = $state(false);
  let schemaOpen = $state(false);
  let saveQueryOpen = $state(false);
  let queryChartExpanded = $state(true);
  let queryConsole = $state<ReturnType<typeof QueryConsole> | null>(null);
  let queryArea = $state<HTMLElement | null>(null);
  const dissolve = { duration: reduceMotion ? 0 : 280, easing: cubicOut };
  const dissolveBar = { duration: reduceMotion ? 0 : 240, delay: reduceMotion ? 0 : 80 };

  const TURN_SORT_FIELDS = {
    startedAt: "started_at",
    durationMs: "duration_ms",
    costUsd: "cost_usd",
    tokens: "tokens",
    model: "model",
    sessionId: "session_id",
    prompt: "prompt",
    host: "host",
    user: "user",
  } as const satisfies Record<TurnSortKey, MetricsTurnSortField>;

  $effect(() => {
    store.useHost(serverId);
  });

  $effect(() => {
    if (!open || loaded || isOrganization) return;
    loaded = true;
    if (!panelOpen && !runtime.shouldSuppressFocus) void tick().then(() => queryConsole?.focusQuery());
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

  const rows = $derived(isOrganization ? (organization.page?.rows ?? []) : toTurnRows(store.result));
  const pagedTurns = $derived(isOrganization || store.hasPagedTurnListing);
  const rendering = $derived<ResultRendering>(
    isOrganization ? { rendering: "turns" } : resultRendering(store.result, store.schema, measure),
  );
  const eventTable = $derived(
    rendering.rendering === "events" && store.result
      ? toEventTable(store.result)
      : null,
  );
  let localTurnSearch = $state("");
  const turnSearch = $derived(isOrganization ? organization.search : pagedTurns ? store.turnSearch : localTurnSearch);
  const visibleRows = $derived(
    pagedTurns ? rows : searchTurns(withinSelection(rows, selection), localTurnSearch),
  );
  const visibleEventRows = $derived(
    eventTable ? eventsWithinSelection(eventTable.rows, selection) : [],
  );

  const listsTurns = $derived(rendering.rendering === "turns" || !store.result);
  const listsRows = $derived(rendering.rendering === "turns" || rendering.rendering === "events");
  const showVolume = $derived(listsRows || !store.result);
  const answerPoints = $derived(
    rendering.rendering === "events" && eventTable
      ? eventPoints(eventTable.rows)
      : rendering.rendering === "turns" && !pagedTurns
        ? turnPoints(withStatus(rows, statusFilter))
        : [],
  );
  const chartPoints = $derived(
    answerPoints.length > 0 ? answerPoints : turnPoints(isOrganization ? rows : store.volumeRows),
  );
  const chartCountLabel = $derived(
    answerPoints.length > 0 && rendering.rendering === "events"
      ? labelForKind(rendering.kind) || rendering.view.replace(/_/g, " ")
      : "Turns",
  );
  const chartWindow = $derived(
    isOrganization
      ? volumeWindow(chartPoints, organization.window.from, organization.window.to)
      : volumeWindow(chartPoints, store.windowFrom, store.windowTo),
  );
  const chartHeading = $derived(
    chartWindow.coversRange
      ? rangeHeading(range, chartCountLabel)
      : `${chartCountLabel} in this result`,
  );

  $effect(() => {
    if (!showVolume) machineSelection = null;
  });

  const presets = $derived(presetsFor(store.form, store.range));

  const resultNote = $derived(
    store.running || store.bootstrapping
      ? waitingNote({
          isUserSql: store.running && store.form === "sql" && !store.generated,
          isUpdate: store.running && !store.generated,
        })
      : store.error
        ? store.asked
          ? "No answer"
          : "Query failed"
        : store.result
          ? `${formatRowCount(store.turnListingSummary?.totalRows ?? store.result.rows.length)} · ${formatDuration(store.lastRunMs)}${
              store.answerWindowStale ? " · asked over the previous range — run again" : ""
            }`
          : "No query has run yet",
  );
  const askedQuestion = $derived(isOrganization ? null : store.asked);
  const answering = $derived(askedQuestion !== null && store.running);

  const awaitingAnswer = $derived(
    isOrganization ? organization.status === "loading" && !organization.summary : store.running || store.bootstrapping,
  );
  const answerError = $derived(isOrganization ? organization.errorMessage : store.error);

  const emptyHint = $derived(
    selection
      ? "The selected window is empty — clear it or widen the range."
      : turnSearch
        ? "Clear or change the search."
      : statusFilter
        ? "Loosen the status filter."
        : isOrganization
          ? "No turns you can see in this window."
          : "Metrics start when a version that records them runs; there is no backfill.",
  );

  const sources: SqlEditorSources = {
    schema: () => store.schema,
    cachedValues: (column) => store.cachedValues(column),
    requestValues: (column) => store.requestValues(column),
    validate: (sql) => store.validateSql(sql),
  };

  function run(form: QueryForm = store.form): void {
    if (form === "nl") void ask(store.question);
    else void store.runSql(store.sqlText);
  }

  async function ask(question: string): Promise<void> {
    await store.compileAndRun(workspace.ctx, question);
    if (!answering) await focusIdleConsole();
  }

  async function focusIdleConsole(): Promise<void> {
    await tick();
    if (!open || runtime.shouldSuppressFocus) return;
    const focused = document.activeElement;
    if (focused === document.body || queryArea?.contains(focused)) queryConsole?.focusQuery();
  }

  function stopQuestion(): void {
    void store.stopQuestion();
    void focusIdleConsole();
  }

  function askAgain(): void {
    if (askedQuestion) void ask(askedQuestion.question);
  }

  function writeSqlInstead(): void {
    store.form = "sql";
    void tick().then(() => queryConsole?.focusQuery());
  }

  function applyPreset(preset: InsightsPreset): void {
    if (preset.form === "nl") {
      store.form = "nl";
      store.question = preset.text;
      run();
    } else {
      void store.runGenerated({ kind: "preset", presetId: preset.id });
    }
  }

  function applySaved(query: SavedMetricsQuery): void {
    if (query.form === "sql" && query.sql) {
      store.form = "sql";
      store.setUserSql(query.sql);
      void store.runSql(query.sql);
    } else if (query.spec) {
      void store.runSpec(query.spec);
    }
  }

  function applyHistory(record: QueryRunRecord): void {
    store.form = record.form;
    if (record.form === "nl") store.question = record.text;
    else store.setUserSql(record.text);
    run();
  }

  function changeRange(next: TimeRange): void {
    if (isOrganization) return void organization.setRange(next);
    machineSelection = null;
    void store.setRange(next);
  }

  function changeSelection(next: TimeSelection | null): void {
    if (isOrganization) return void organization.setSelection(next);
    machineSelection = next;
    if (pagedTurns) void store.setTurnSelection(next);
  }

  function changeTurnSort(next: TurnSort): void {
    if (isOrganization) return void organization.setSort(next);
    machineSort = next;
    if (pagedTurns) {
      void store.setTurnSort({ field: TURN_SORT_FIELDS[next.key], dir: next.dir });
    }
  }

  function changeTurnSearch(next: string): void {
    if (isOrganization) organization.setSearch(next);
    else if (pagedTurns) store.setTurnSearch(next);
    else localTurnSearch = next;
  }

  function changeTurnStatus(next: TurnStatusFilter | null): void {
    if (isOrganization) return void organization.setStatusFilter(next);
    machineStatusFilter = next;
    if (pagedTurns) void store.setTurnStatus(next);
  }

  function changeTurnHost(hostId: string | null | undefined): void {
    if (isOrganization) void organization.setHost(hostId ?? null);
    else void store.setTurnHost(hostId);
  }

  function refresh(): void {
    void (isOrganization ? organization.refresh() : store.refresh());
  }

  async function saveCurrent(name: string): Promise<void> {
    try {
      await store.saveCurrent(name);
      saveQueryOpen = false;
      toasts.success(`Saved “${name}”`);
    } catch (cause) {
      toasts.error(cause instanceof Error ? cause.message : "Could not save the query");
    }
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

  async function insertColumn(name: string): Promise<void> {
    schemaOpen = false;
    store.form = "sql";
    await tick();
    queryConsole?.insertIntoSql(name);
  }

  const openTraceId = $derived(params.traceId ?? null);
  const openSpanId = $derived(params.spanId ?? null);
  const openSessionId = $derived(params.sessionId ?? null);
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
    closePanel();
  }
  const panelOpen = $derived(openTraceId !== null || openSessionId !== null);

  let pageWidth = $state(0);
  let panelFullScreenChoice = $state(false);
  const roomForSplit = $derived(canSplitDetailPanel(pageWidth));
  let savedPanelWidth = $state(readSavedDetailPanelWidth("insights"));
  const panelWidth = $derived(detailPanelWidth("insights", savedPanelWidth, pageWidth));
  const maxPanelWidth = $derived(clampDetailPanelWidth(Number.POSITIVE_INFINITY, pageWidth));
  const panelFullScreen = $derived(panelOpen && (panelFullScreenChoice || !roomForSplit));
  const splitList = $derived(panelOpen && !panelFullScreen);

  const railTurns = $derived.by(() => {
    const narrowed = searchTurns(withStatus(visibleRows, statusFilter), turnSearch);
    return pagedTurns ? narrowed : sortTurns(narrowed, sort);
  });
  let railScrollTop = $state(0);
  let railSearchEl = $state<HTMLInputElement | null>(null);
  const railFold = new FoldingToolbar(
    () => railScrollTop,
    () => !!turnSearch,
    () => railSearchEl,
  );
  const railCondensed = $derived(railFold.condensed);

  const railStatusCounts = $derived(
    (pagedTurns ? listingSummary?.statusCounts : undefined) ?? countByStatus(visibleRows),
  );

  const railItems = $derived(
    rendering.rendering === "events" && eventTable
      ? railItemsFromEvents(eventTable.columns, visibleEventRows, rendering.kind)
      :
        railItemsFromTurns(railTurns).map((item) => (isOrganization ? { ...item, sessionId: null } : item)),
  );
  const railIndex = $derived(railIndexOf(railItems, openTraceId, openSpanId));
  const listLabel = $derived(
    rendering.rendering === "events"
      ? "Events"
      : rendering.rendering === "turns" || !store.result
        ? "Turns"
        : "Results",
  );

  function openRailItem(item: RailItem): void {
    const row = isOrganization ? rows.find((candidate) => candidate.traceId === item.traceId) : null;
    if (row) openTurn(row);
    else workspace.openInsightsTurn(item.traceId, item.spanId ?? undefined);
  }

  function openTurn(row: TurnRow): void {
    if (organizationId && row.hostId) workspace.openOrganizationInsightsTurn(organizationId, row.hostId, row.traceId);
    else workspace.openInsightsTurn(row.traceId);
  }

  const organizationTurn = $derived.by(() => {
    const id = organizationId;
    const host = params.hostId;
    const trace = params.traceId;
    if (!id || !host || !trace) return null;
    return {
      read: organization.traceFor(host, trace),
      rows,
      onOpenTurn: (traceId: string) => workspace.openOrganizationInsightsTurn(id, host, traceId),
      onOpenSpan: (spanId: string) => workspace.openOrganizationInsightsTurn(id, host, trace, spanId),
    };
  });

  function openSpan(traceId: string, spanId: string | null): void {
    workspace.openInsightsTurn(traceId, spanId ?? undefined);
  }

  function stepPanel(delta: number): void {
    if (railIndex === -1 || railItems.length === 0) return;
    const next = railItems[(railIndex + delta + railItems.length) % railItems.length];
    if (next) openRailItem(next);
  }

  function closePanel(): void {
    panelFullScreenChoice = false;
    if (organizationId) workspace.openOrganizationInsights(organizationId);
    else workspace.openInsights();
  }

  function closePage(): void {
    workspace.router.close("insights");
    requestInputFocus();
  }

  function toggleFullScreen(): void {
    panelFullScreenChoice = !panelFullScreenChoice;
  }

  useScope("insights", { active: () => open });
  useKeybinding(
    "insights.close",
    () => {
      if (saveQueryOpen) {
        saveQueryOpen = false;
        return;
      }
      if (schemaOpen) {
        schemaOpen = false;
        return;
      }
      if (panelOpen) {
        if (panelFullScreenChoice && roomForSplit) panelFullScreenChoice = false;
        else closePanel();
        return;
      }
      if (answering) {
        stopQuestion();
        return;
      }
      closePage();
    },
    { enabled: () => open },
  );
  useKeybinding("insights.natural-language", () => (store.form = "nl"), { enabled: () => open && !isOrganization && !answering });
  useKeybinding("insights.sql", () => (store.form = "sql"), { enabled: () => open && !isOrganization && !answering });
  useKeybinding("insights.refresh", refresh, { enabled: () => open && !answering });
  useKeybinding(
    "insights.schema",
    () => {
      schemaOpen = !schemaOpen;
    },
    { enabled: () => open && !isOrganization },
  );
</script>

<svelte:window
  onpointerdown={railFold.pressStarted}
  onpointerup={railFold.pressEnded}
  onpointercancel={railFold.pressEnded}
/>

{#snippet railCrumbs()}
  <InsightsCondensedCrumbs
    {sort}
    onSortChange={changeTurnSort}
    {statusFilter}
    onStatusFilterChange={changeTurnStatus}
    onSearch={railFold.unfoldSearch}
  />
{/snippet}

{#snippet resizeHandle()}
  <DetailPanelResizeHandle
    width={panelWidth}
    maxWidth={maxPanelWidth}
    label="Resize the Insights panel"
    onResize={(width) => (savedPanelWidth = clampDetailPanelWidth(width, pageWidth))}
    onCommit={(width) => saveDetailPanelWidth("insights", clampDetailPanelWidth(width, pageWidth))}
  />
{/snippet}

{#snippet railFilters()}
  <InsightsRailToolbar
    bind:searchEl={railSearchEl}
    onSearchFocusChange={railFold.searchFocusChanged}
    search={turnSearch}
    onSearchChange={changeTurnSearch}
    {sort}
    onSortChange={changeTurnSort}
    {statusFilter}
    onStatusFilterChange={changeTurnStatus}
    counts={railStatusCounts}
    hostChoices={pagedTurns ? visibleHostChoices : []}
    hostFilter={isOrganization ? (organization.hostId ?? undefined) : store.turnHost}
    onHostFilterChange={changeTurnHost}
  />
{/snippet}

{#snippet scopeMenu()}
  <InsightsScopeMenu
    organizations={organization.organizations ?? []}
    currentOrganizationId={organizationId}
    {machineName}
    onMachine={() => workspace.openInsights()}
    onOrganization={(id) => workspace.openOrganizationInsights(id)}
  />
{/snippet}

{#snippet resetAction()}
  <button
    type="button"
    class="h-6 shrink-0 cursor-pointer rounded-md px-2 text-insights-chrome text-muted-foreground transition-colors hover:bg-[var(--wash-1)] hover:text-foreground"
    title="Back to the default question"
    onclick={() => void store.resetToDefault()}>Reset</button
  >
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
    <PageCrumbLine
      page="insights"
      scope={scopeMenu}
      trailingCrumb={listLabel}
      actions={isOrganization ? undefined : resetAction}
      onClose={closePage}
    />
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
    <div bind:this={queryArea} class="group/query relative shrink-0" data-answering={answering}>
      {#if askedQuestion && answering}
        <div class="z-10 group-data-[answering=false]/query:absolute group-data-[answering=false]/query:inset-x-0 group-data-[answering=false]/query:top-0" out:fade={dissolveBar}>
          <QuestionBar asked={askedQuestion} {range} onStop={stopQuestion} />
        </div>
      {/if}
      <div class={answering ? "hidden" : "contents"}>
        <QueryConsole
          bind:this={queryConsole}
          form={store.form}
          onFormChange={(form: QueryForm) => (store.form = form)}
          question={store.question}
          onQuestionChange={(value) => (store.question = value)}
          sqlText={store.sqlText}
          onSqlChange={(value) => store.setUserSql(value)}
          onRun={run}
          running={store.running}
          {range}
          onRangeChange={changeRange}
          {resultNote}
          {schemaRevision}
          {schemaOpen}
          onOpenSchema={() => (schemaOpen = true)}
          {sources}
          savedQueries={store.savedQueries}
          history={store.history}
          {presets}
          onPreset={applyPreset}
          onSaved={applySaved}
          onDeleteSaved={(id) => void store.deleteSaved(id)}
          onSaveCurrent={() => (saveQueryOpen = true)}
          onHistory={applyHistory}
          organizationQuestions={isOrganization ? ORGANIZATION_QUESTIONS : null}
          onOrganizationQuestion={(question) => void organization.setSort(question.sort)}
        />
      </div>
    </div>

    {#if answerError && !askedQuestion}
      <p
        class="shrink-0 rounded-lg px-3 py-2 text-insights-chrome leading-relaxed"
        style="background:color-mix(in oklch, var(--failure) 8%, transparent);color:var(--failure)"
        role="alert"
      >
        {answerError}
      </p>
    {/if}

    <div class="group/answer relative flex min-h-0 flex-1 flex-col" data-waiting={answering || awaitingAnswer}>
      {#if askedQuestion && answering}
        <div class="flex min-h-0 flex-1 flex-col group-data-[waiting=false]/answer:absolute group-data-[waiting=false]/answer:inset-0" out:fade={dissolve}>
          <AwaitedResult columnNames={askedQuestion.columns} />
        </div>
      {:else if askedQuestion}
        <div class="shrink-0" in:fade={dissolve}>
          <QuestionFailure
            asked={askedQuestion}
            {range}
            error={store.error ?? "The question has no answer."}
            onAskAgain={askAgain}
            onWriteSql={writeSqlInstead}
          />
        </div>
      {:else if awaitingAnswer}
        <div class="flex min-h-0 flex-1 flex-col gap-3 group-data-[waiting=false]/answer:absolute group-data-[waiting=false]/answer:inset-0" out:fade={dissolve}>
          <InsightsResultSkeleton />
        </div>
      {:else}
        <div class="flex min-h-0 flex-1 flex-col gap-3" in:fade={dissolve}>
          {#if showVolume}
            <VolumeChart
              points={chartPoints}
              aggregateBuckets={pagedTurns ? listingSummary?.volume : undefined}
              aggregateStats={pagedTurns ? listingSummary?.stats : undefined}
              heading={chartHeading}
              countLabel={chartCountLabel}
              from={chartWindow.from}
              to={chartWindow.to}
              {selection}
              onSelectionChange={changeSelection}
            />
          {/if}

          {#if rendering.rendering === "turns" || !store.result}
            {#key organizationId}
            <TurnList
              rows={visibleRows}
              {sort}
              onSortChange={changeTurnSort}
              {statusFilter}
              onStatusFilterChange={changeTurnStatus}
              {grouped}
              onGroupedChange={(next) => (grouped = next)}
              selectedTraceId={openTraceId}
              onOpenTurn={openTurn}
              onOpenSession={isOrganization ? undefined : (sessionId) => void openSession(sessionId)}
              sessionName={isOrganization ? undefined : (sessionId) => store.sessionName(sessionId)}
              flags={isOrganization ? undefined : store.turnFlags}
              {emptyHint}
              totalRows={pagedTurns ? listingSummary?.totalRows : undefined}
              pageIndex={isOrganization ? organization.pageIndex : pagedTurns ? store.turnPageIndex : undefined}
              pageSize={isOrganization ? organization.pageSize : pagedTurns ? store.turnPageSize : undefined}
              onPageChange={isOrganization ? (page) => void organization.setPage(page) : pagedTurns ? (page) => void store.setTurnPage(page) : undefined}
              onPageSizeChange={isOrganization
                ? (size) => void organization.setPageSize(size)
                : pagedTurns
                  ? (size) => void store.setTurnPageSize(size)
                  : undefined}
              rowsLoading={isOrganization ? organization.pageLoading : pagedTurns && store.turnRowsLoading}
              fullStatusCounts={pagedTurns ? listingSummary?.statusCounts : undefined}
              fullP95DurationMs={pagedTurns ? listingSummary?.stats.p95DurationMs : undefined}
              search={turnSearch}
              onSearchChange={changeTurnSearch}
              {hostLabel}
              hostChoices={pagedTurns ? visibleHostChoices : []}
              hostFilterLabel={hostChoices.find((choice) => choice.hostId === (isOrganization ? organization.hostId ?? undefined : store.turnHost))?.label}
              hostFilter={isOrganization ? (organization.hostId ?? undefined) : store.turnHost}
              onHostFilterChange={changeTurnHost}
              showUser={isOrganization}
              userChoices={isOrganization ? organizationMemberChoices(organization.summary) : []}
              userFilter={organization.userId}
              onUserFilterChange={isOrganization ? (userId) => void organization.setMember(userId ?? null) : undefined}
              pulling={!isOrganization && pagedTurns && (store.insightPull?.pulling ?? false)}
              pullError={isOrganization ? null : (store.insightPull?.error ?? null)}
            />
            {/key}
          {:else if rendering.rendering === "events" && eventTable}
            <EventList
              table={eventTable}
              view={rendering.view}
              kind={rendering.kind}
              rows={visibleEventRows}
              onOpenSpan={openSpan}
              {emptyHint}
            />
          {:else if rendering.rendering === "trend" || rendering.rendering === "ranking"}
            <QueryResultChart
              {rendering}
              chartId={`query-${rendering.rendering}-chart-${paneId}`}
              bind:expanded={queryChartExpanded}
              onMeasureChange={(name) => (measure = name)}
            />
            <ResultTable result={store.result} />
          {:else}
            <ResultTable result={store.result} />
          {/if}
        </div>
      {/if}
    </div>
  </div>

  {#if splitList}
    <div class="flex min-h-0 w-(--insights-list-width) flex-1 flex-col">
      <ListPage
        split
        chromeHead
        contentOwnsScroll
        page="insights"
        onRefresh={refresh}
        refreshing={isOrganization ? organization.status === "loading" : store.running}
        onClose={closePage}
        filters={listsTurns ? railFilters : undefined}
        toolbarFilters
        wrapFilters
        condensed={listsTurns && railCondensed}
        condensedCrumbs={railCrumbs}
      >
        <InsightsRail
          items={railItems}
          heading={listLabel}
          selectedIndex={railIndex}
          onOpenItem={openRailItem}
          onOpenSession={(sessionId) => void openSession(sessionId)}
          flags={isOrganization ? undefined : store.turnFlags}
          {emptyHint}
          bind:scrollTop={railScrollTop}
        />
      </ListPage>
    </div>
  {/if}

  {#if panelOpen}
    <div
      class="flex flex-col bg-background {panelFullScreen
        ? 'absolute inset-0 z-20'
        : 'absolute inset-y-0 right-0 left-(--insights-list-width) z-10 min-w-0 shadow-[-1px_0_0_var(--hairline-strong)]'}"
      transition:fly={{ x: 14, duration: reduceMotion ? 0 : 200 }}
    >
      {#if !panelFullScreen}{@render resizeHandle()}{/if}
      {#if openTraceId}
        <TurnDetailPanel
          traceId={openTraceId}
          spanId={openSpanId}
          fullScreen={panelFullScreen}
          onToggleFullScreen={roomForSplit ? toggleFullScreen : undefined}
          {listLabel}
          onClose={closePanel}
          position={railIndex + 1}
          total={railItems.length}
          onStep={stepPanel}
          organization={organizationTurn}
        />
      {:else}
        <TurnDetailSkeleton />
      {/if}
    </div>
  {/if}
  </div>

  {#if schemaOpen}
    <SchemaSheet
      schema={store.schema}
      onClose={() => (schemaOpen = false)}
      onInsertColumn={(name) => void insertColumn(name)}
    />
  {/if}

  {#if saveQueryOpen}
    <SaveQueryDialog
      onClose={() => (saveQueryOpen = false)}
      onSave={saveCurrent}
    />
  {/if}
</div>
