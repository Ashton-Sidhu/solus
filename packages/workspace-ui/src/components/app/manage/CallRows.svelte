<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import { createColumnHelper, createTable, functionalUpdate, type SortingState } from "@tanstack/svelte-table";
  import { Sparkles as ModelIcon } from "@lucide/svelte";
  import type { AppCallTerm, AppCallView, AppWebhookView } from "@solus/contracts/apps";
  import DataTableEmptyState from "../../insights/data-table/DataTableEmptyState.svelte";
  import DataTableColumnsMenu from "../../insights/data-table/DataTableColumnsMenu.svelte";
  import DataTablePagination from "../../insights/data-table/DataTablePagination.svelte";
  import TraceTable from "../../insights/data-table/TraceTable.svelte";
  import { insightsTableFeatures, type InsightsTableFeatures } from "../../insights/data-table/data-table-features";
  import { MIN_TRACK_PX } from "../../insights/lib/table-grid";
  import * as Table from "../../ui/table";
  import { CALL_COLUMNS, callColumn, callSortValue } from "./lib/call-traces";
  import { spansMultipleDays } from "../../insights/lib/format";
  import { Button } from "../../ui/button";
  import CallSheet from "./CallSheet.svelte";
  import StateIcon from "./StateIcon.svelte";
  import { appTime } from "../lib/app-view";
  import {
    CALL_FIELDS,
    DEFAULT_CALL_COLUMNS,
    callChipText,
    callClockText,
    callMessage,
    callMillisText,
    callRunGroups,
    callDurationText,
    type CallFieldName,
    type CallFixFacts,
  } from "./lib/activity";
  import { callState } from "./lib/states";

  interface Props {
    serverId: string;
    appId: string;
    calls: AppCallView[];
    webhooks: AppWebhookView[];
    openCallId: string | null;
    onOpenRun?: (runId: string) => void;
    onAskAgent?: (call: CallFixFacts) => void;
    onFilter?: (term: AppCallTerm) => void;
    onToggleColumn?: (field: CallFieldName) => void;
    columns?: CallFieldName[];
    sorting?: SortingState;
    pointedCallId?: string | null;
    groupByRun?: boolean;
    p95Ms?: number | null;
    liveVersion?: number | null;
    toolbar?: Snippet;
    noRows?: Snippet;
    aside?: Snippet;
    summary?: string;
    isStale?: boolean;
    onLoadMore?: () => void;
  }
  let {
    serverId,
    appId,
    calls,
    webhooks,
    openCallId = $bindable(),
    onOpenRun,
    onAskAgent,
    onFilter,
    onToggleColumn,
    columns = $bindable([...DEFAULT_CALL_COLUMNS]),
    sorting = $bindable([{ id: "startedAt", desc: true }]),
    pointedCallId = $bindable(null),
    groupByRun = false,
    p95Ms = null,
    liveVersion = null,
    toolbar,
    noRows,
    aside,
    summary,
    isStale = false,
    onLoadMore,
  }: Props = $props();

  let list = $state<HTMLElement | null>(null);
  const withDay = $derived(spansMultipleDays(calls.map((call) => call.startedAt)));
  const columnHelper = createColumnHelper<InsightsTableFeatures, AppCallView>();
  const definitions = columnHelper.columns(CALL_COLUMNS.map(({ key, label, size, align }) =>
    columnHelper.accessor((call) => callSortValue(call, key), {
      id: key,
      header: label,
      size,
      minSize: MIN_TRACK_PX,
      enableHiding: key !== "startedAt",
      sortFn: align === "end" || key === "startedAt" ? "basic" : "alphanumeric",
      sortDescFirst: align === "end" || key === "startedAt",
      sortUndefined: "last",
    }),
  ));
  const visibility = $derived(Object.fromEntries(CALL_FIELDS.map(({ name }) => [name, columns.includes(name)])));
  const dataTable = createTable({
    features: insightsTableFeatures,
    get data() { return calls; },
    columns: definitions,
    state: {
      get sorting() { return sorting; },
      get columnVisibility() { return visibility; },
    },
    onSortingChange: (update) => (sorting = functionalUpdate(update, sorting)),
    onColumnVisibilityChange: (update) => {
      const next = functionalUpdate(update, visibility);
      columns = CALL_FIELDS.flatMap(({ name }) => next[name] === false ? [] : [name]);
    },
    enableSortingRemoval: false,
    columnResizeMode: "onChange",
    autoResetPageIndex: false,
    initialState: { pagination: { pageIndex: 0, pageSize: 25 } },
  });

  const ordered = $derived(dataTable.getSortedRowModel().rows.map((row) => row.original));
  const groups = $derived(groupByRun ? callRunGroups(ordered) : []);
  const sheetCalls = $derived(groupByRun ? groups.flatMap((group) => group.calls) : ordered);
  const openCall = $derived(openCallId ? sheetCalls.find((call) => call.id === openCallId) : null);

  let previousSort: SortingState | undefined;
  $effect(() => {
    const reset = previousSort !== sorting || isStale;
    previousSort = sorting;
    const { pageIndex, pageSize } = dataTable.atoms.pagination.get();
    const index = openCall && !groupByRun ? ordered.indexOf(openCall) : -1;
    const lastPage = Math.max(0, Math.ceil(ordered.length / pageSize) - 1);
    const page = index >= 0 ? Math.floor(index / pageSize) : reset ? 0 : Math.min(pageIndex, lastPage);
    if (pageIndex !== page) dataTable.setPageIndex(page);
  });

  async function closeSheet() {
    const callId = openCallId;
    openCallId = null;
    if (callId === null) return;
    await tick();
    const row = list?.querySelector<HTMLElement>(`[data-trace-row="${CSS.escape(callId)}"]`);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  }
</script>

<section class="flex min-w-0 flex-col gap-3" aria-label="Calls" data-testid="app-calls" bind:this={list}>
  <header class="flex min-w-0 flex-wrap items-center gap-2">
    {@render toolbar?.()}
    <span class="flex-1"></span>
    <DataTableColumnsMenu table={dataTable} />
  </header>
  <div class="grid min-w-0 grid-cols-1 items-start gap-4 {aside ? '@min-[52rem]/pane:grid-cols-[12.5rem_minmax(0,1fr)]' : ''}">
    {#if aside}<div class="min-w-0">{@render aside()}</div>{/if}
    <div class="flex min-w-0 flex-col">
      <TraceTable
        {dataTable}
        growColumn="operation"
        head={callColumn}
        rowKey={(call) => call.id}
        selectedKey={openCallId}
        pointedKey={pointedCallId}
        onPoint={(key) => (pointedCallId = key)}
        onOpen={(call) => (openCallId = call.id)}
        rowMenuActions={(call) => [{ label: "Open call", run: () => (openCallId = call.id) }]}
        rowsLoading={isStale}
        groupedRows={groupByRun ? runRows : undefined}
        cell={callCell}
      >
        {#snippet empty()}
          {#if noRows}
            {@render noRows()}
          {:else}
            <DataTableEmptyState filtered={false} title="No calls" description="No call is in view." />
          {/if}
        {/snippet}
      </TraceTable>
      {#if !groupByRun && ordered.length > 0}
        <DataTablePagination table={dataTable} />
      {/if}
      {#if summary || onLoadMore}
        <footer class="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-insights-chrome text-muted-foreground">
          <span class="truncate tabular-nums" role="status">{summary ?? ""}</span>
          {#if onLoadMore}
            <Button size="xs" variant="ghost" onclick={onLoadMore}>Show more</Button>
          {/if}
        </footer>
      {/if}
    </div>
  </div>
</section>

{#snippet callCell(call: AppCallView, columnId: string, indent: number)}
  {@const column = callColumn(columnId)}
  {#if column.key === "startedAt"}
    <span class="flex min-w-0 items-center gap-2" style="padding-left:{indent}px">
      <span class="flex w-4 shrink-0 justify-center">
        {#if call.outcome !== "ok"}
          <StateIcon state={callState(call.outcome)} size={15} label={call.outcome === "failed" ? "Failed" : "Running"} />
        {:else if call.kind === "model"}
          <ModelIcon size={15} strokeWidth={1.75} class="text-muted-foreground" aria-label="Model call" />
        {/if}
      </span>
      <span class="truncate text-insights-table tabular-nums text-muted-foreground" title="{new Date(call.startedAt).toLocaleString()} · {appTime(call.startedAt)}">
        {callClockText(call.startedAt, withDay)}{callMillisText(call.startedAt)}
      </span>
    </span>
  {:else if column.key === "operation"}
    {@const message = callMessage(call)}
    <span class="block truncate text-insights-table" title={message ? `${call.operation} · ${message}` : call.operation}>
      {call.operation}{#if message}<span class="text-muted-foreground"> · {message}</span>{/if}
    </span>
  {:else if column.key === "duration"}
    {@const slow = p95Ms !== null && call.durationMs !== null && call.durationMs >= p95Ms}
    <span class="block text-right text-insights-table tabular-nums {slow ? 'font-semibold' : ''}">{callDurationText(call)}</span>
  {:else}
    {@const text = callChipText(call, column.key)}
    <span class="block truncate text-insights-table text-muted-foreground {column.align === 'end' ? 'text-right tabular-nums' : ''}" title={text ?? undefined}>{text ?? "—"}</span>
  {/if}
{/snippet}

{#snippet runRows(renderRow: Snippet<[AppCallView, number]>)}
  {#each groups as group (group.runId)}
    <Table.Row class="border-0 bg-[var(--wash-1)]">
      <Table.Cell colspan={dataTable.getVisibleLeafColumns().length} class="px-3 py-1">
        <div class="flex h-8 min-w-0 items-center gap-3 text-insights-table">
          <span class="truncate font-medium">{group.workflow ?? "Not in a run"}</span>
          {#if group.runId}<span class="truncate text-muted-foreground">{group.runId}</span>{/if}
          <span class="shrink-0 tabular-nums text-muted-foreground">{group.calls.length} {group.calls.length === 1 ? "call" : "calls"}</span>
          {#if group.runId && onOpenRun}
            {@const runId = group.runId}
            <Button size="xs" variant="ghost" class="ml-auto" onclick={() => onOpenRun(runId)}>Open run</Button>
          {/if}
        </div>
      </Table.Cell>
    </Table.Row>
    {#each group.calls as call (call.id)}
      {@render renderRow(call, 14)}
    {/each}
  {/each}
{/snippet}

{#if openCall}
  <CallSheet
    {serverId}
    {appId}
    call={openCall}
    calls={sheetCalls}
    {webhooks}
    {p95Ms}
    {liveVersion}
    {columns}
    {onOpenRun}
    {onAskAgent}
    {onFilter}
    {onToggleColumn}
    onOpenCall={(callId) => (openCallId = callId)}
    onClose={() => void closeSheet()}
  />
{/if}
