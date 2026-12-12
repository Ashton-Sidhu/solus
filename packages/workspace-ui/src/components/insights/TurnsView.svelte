<script lang="ts">
  import { cubicOut } from "svelte/easing";
  import { prefersReducedMotion } from "svelte/motion";
  import { fade } from "svelte/transition";
  import AnswerNote from "./AnswerNote.svelte";
  import AwaitedResult from "./AwaitedResult.svelte";
  import EventList from "./EventList.svelte";
  import { insightsStore as store } from "./insights.store.svelte";
  import InsightsResultSkeleton from "./InsightsResultSkeleton.svelte";
  import { formatDuration, formatRowCount } from "./lib/format";
  import { organizationMemberChoices } from "./lib/organization-insights";
  import type { GraphPoint } from "./lib/turn-graph";
  import type { TurnHostChoice } from "./lib/turn-hosts";
  import type { TurnRow } from "./lib/turn-rows";
  import { organizationInsightsStore as organization } from "./organization-insights.store.svelte";
  import QueryResultChart from "./QueryResultChart.svelte";
  import QuestionFailure from "./QuestionFailure.svelte";
  import ReadFailure from "./ReadFailure.svelte";
  import ResultTable from "./ResultTable.svelte";
  import type { TurnListing } from "./turn-listing.svelte";
  import TurnGraph from "./TurnGraph.svelte";
  import TurnGraphHeader from "./TurnGraphHeader.svelte";
  import TurnList from "./TurnList.svelte";

  interface Props {
    listing: TurnListing;
    selectedTraceId: string | null;
    hostChoices: TurnHostChoice[];
    hostFilterLabel: string | undefined;
    hostLabel: (row: TurnRow) => string;
    chartId: string;
    onOpenTurn: (traceId: string, spanId?: string | null) => void;
    onOpenSession: (sessionId: string) => void;
    onAskAgain: () => void;
    onWriteSql: () => void;
  }

  let { listing, selectedTraceId, hostChoices, hostFilterLabel, hostLabel, chartId, onOpenTurn, onOpenSession, onAskAgain, onWriteSql }: Props = $props();

  let chartExpanded = $state(true);

  const dissolve = $derived({ duration: prefersReducedMotion.current ? 0 : 280, easing: cubicOut });
  const isOrganization = $derived(listing.isOrganization);
  const asked = $derived(isOrganization ? null : store.asked);
  const answering = $derived(asked !== null && store.running);
  const isWaiting = $derived(
    isOrganization ? organization.status === "loading" && !organization.summary : (store.running || store.bootstrapping) && !store.hasPagedTurnListing,
  );
  const error = $derived(isOrganization ? organization.errorMessage : store.error);
  const hasAnswer = $derived(isOrganization ? organization.summary !== null : store.result !== null || store.hasPagedTurnListing);
  const isDefaultListing = $derived(isOrganization || store.generated?.kind === "explore");
  const answerNote = $derived(
    store.generated?.kind === "session"
      ? "One session"
      : store.generated?.kind === "task"
        ? "One issue"
        : store.result
          ? `${formatRowCount(store.result.rows.length)} in ${formatDuration(store.lastRunMs)}${store.answerWindowStale ? ". This answer is from the period before. Run it again." : ""}`
          : "",
  );
  const emptyHint = $derived(
    listing.selection
      ? "No turns in this period. Clear it, or make it longer."
      : listing.search
        ? "Change or clear the search."
        : listing.statusFilter
          ? "Show every status to see more turns."
          : isOrganization
            ? "You can see no turns in this period."
            : "Solus records turns from the version that added Insights.",
  );

  function retry(): void {
    if (isOrganization || store.generated) listing.refresh();
    else void store.runSql(store.sqlText);
  }

  function openPoint(point: GraphPoint): void {
    onOpenTurn(point.traceId, point.spanId);
  }
</script>

{#if error && !asked}
  <ReadFailure message={error} onRetry={retry} />
{/if}

<div class="group/answer relative flex min-h-0 flex-1 flex-col" data-waiting={answering || isWaiting}>
  {#if asked && answering}
    <div class="flex min-h-0 flex-1 flex-col group-data-[waiting=false]/answer:absolute group-data-[waiting=false]/answer:inset-0" out:fade={dissolve}>
      <AwaitedResult columnNames={asked.columns} />
    </div>
  {:else if asked}
    <div class="shrink-0" in:fade={dissolve}>
      <QuestionFailure {asked} range={listing.range} error={store.error ?? "The question has no answer."} {onAskAgain} {onWriteSql} />
    </div>
  {:else if isWaiting}
    <div class="flex min-h-0 flex-1 flex-col gap-3 group-data-[waiting=false]/answer:absolute group-data-[waiting=false]/answer:inset-0" out:fade={dissolve}>
      <InsightsResultSkeleton />
    </div>
  {:else}
    <div class="flex min-h-0 flex-1 flex-col" in:fade={dissolve}>
      {#if !isDefaultListing}
        <AnswerNote note={error ? "" : answerNote} onBack={() => void store.resetToDefault()} />
      {/if}
      {#if hasAnswer && listing.hasGraph}
        <div class="flex shrink-0 flex-col gap-4 px-2.5 pb-4 @max-[34rem]:px-0">
          <TurnGraphHeader
            count={listing.count}
            noun={listing.noun}
            sampled={listing.drawnCount}
            typical={listing.typicalReading}
            period={listing.selection}
            onClearPeriod={() => listing.setSelection(null)}
            measure={listing.graphMeasure}
            onMeasureChange={listing.listsTurns && listing.graph.points ? (measure) => (listing.graphMeasure = measure) : undefined}
          />
          <TurnGraph
            graph={listing.graph}
            periodGraph={listing.periodGraph}
            measure={listing.listsTurns ? listing.graphMeasure : "duration"}
            domain={listing.domain}
            selection={listing.selection}
            onSelectionChange={(period) => listing.setSelection(period)}
            pointedKey={listing.pointedKey}
            onPointedChange={(key) => (listing.pointedKey = key)}
            onOpenPoint={openPoint}
            label="{listing.label} over time"
          />
        </div>
      {/if}

      {#if hasAnswer && listing.listsTurns}
        {#key isOrganization}
          <TurnList
            rows={listing.visibleRows}
            sort={listing.sort}
            onSortChange={(sort) => listing.setSort(sort)}
            statusFilter={listing.statusFilter}
            statusCounts={listing.statusCounts}
            onStatusFilterChange={(status) => listing.setStatusFilter(status)}
            grouped={listing.grouped}
            onGroupedChange={(grouped) => (listing.grouped = grouped)}
            {selectedTraceId}
            pointedTraceId={listing.pointedKey}
            onPoint={(traceId) => (listing.pointedKey = traceId)}
            onOpenTurn={(row) => onOpenTurn(row.traceId)}
            onOpenSession={isOrganization ? undefined : onOpenSession}
            sessionName={isOrganization ? undefined : (sessionId) => store.sessionName(sessionId)}
            flags={isOrganization ? undefined : store.turnFlags}
            {emptyHint}
            totalRows={listing.isPaged ? listing.summary?.totalRows : undefined}
            pageIndex={isOrganization ? organization.pageIndex : listing.isPaged ? store.turnPageIndex : undefined}
            pageSize={isOrganization ? organization.pageSize : listing.isPaged ? store.turnPageSize : undefined}
            onPageChange={isOrganization ? (page) => void organization.setPage(page) : listing.isPaged ? (page) => void store.setTurnPage(page) : undefined}
            onPageSizeChange={isOrganization
              ? (size) => void organization.setPageSize(size)
              : listing.isPaged
                ? (size) => void store.setTurnPageSize(size)
                : undefined}
            rowsLoading={isOrganization ? organization.pageLoading : listing.isPaged && (store.running || store.turnRowsLoading)}
            fullP95DurationMs={listing.isPaged ? listing.summary?.stats.p95DurationMs : undefined}
            search={listing.search}
            onSearchChange={(search) => listing.setSearch(search)}
            {hostLabel}
            {hostChoices}
            {hostFilterLabel}
            hostFilter={isOrganization ? (organization.hostId ?? undefined) : store.turnHost}
            onHostFilterChange={(hostId) => listing.setHost(hostId)}
            showUser={isOrganization}
            userChoices={isOrganization ? organizationMemberChoices(organization.summary) : []}
            userFilter={organization.userId}
            onUserFilterChange={isOrganization ? (userId) => void organization.setMember(userId ?? null) : undefined}
            pulling={!isOrganization && listing.isPaged && (store.insightPull?.pulling ?? false)}
            pullError={isOrganization ? null : (store.insightPull?.error ?? null)}
          />
        {/key}
      {:else if listing.rendering.rendering === "events" && listing.eventTable}
        <EventList
          table={listing.eventTable}
          rows={listing.visibleEventRows}
          onOpenSpan={onOpenTurn}
          {emptyHint}
        />
      {:else if listing.rendering.rendering === "trend" || listing.rendering.rendering === "ranking"}
        <QueryResultChart
          rendering={listing.rendering}
          {chartId}
          bind:expanded={chartExpanded}
          onMeasureChange={(name) => (listing.chartMeasure = name)}
          selection={listing.selection}
          onSelectionChange={(period) => listing.setSelection(period)}
        />
        {#if store.result}<ResultTable result={store.result} includesRow={listing.includesResultRow} />{/if}
      {:else if store.result}
        <ResultTable result={store.result} />
      {/if}
    </div>
  {/if}
</div>
