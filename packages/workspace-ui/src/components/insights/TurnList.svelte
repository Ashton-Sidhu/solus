<script lang="ts">
  import { untrack } from "svelte";
  import {
    createColumnHelper,
    createTable,
    functionalUpdate,
    type SortingState,
  } from "@tanstack/svelte-table";
  import {
    ChevronDown as CaretDownIcon,
    ChevronRight as CaretRightIcon,
    Layers2 as StackSimpleIcon,
    MessageSquare as SessionIcon,
    CloudDownload as FetchIcon,
  } from "@lucide/svelte";
  import * as Table from "../ui/table";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import DataTableEmptyState from "./data-table/DataTableEmptyState.svelte";
  import DataTableColumnsMenu from "./data-table/DataTableColumnsMenu.svelte";
  import DataTableContextMenu from "./data-table/DataTableContextMenu.svelte";
  import DataTablePagination from "./data-table/DataTablePagination.svelte";
  import DataTableResizeHandle from "./data-table/DataTableResizeHandle.svelte";
  import DataTableSortIcon from "./data-table/DataTableSortIcon.svelte";
  import DataTableToolbar from "./data-table/DataTableToolbar.svelte";
  import {
    isColumnResized,
    nudgeColumnSize,
    resetColumnSize,
    seedColumnSize,
  } from "./data-table/column-sizing";
  import {
    cellContextFrom,
    hasTextSelection,
    type CellContext,
  } from "./data-table/table-pointer";
  import {
    insightsTableFeatures,
    type InsightsTableFeatures,
  } from "./data-table/data-table-features";
  import {
    formatClock,
    formatCost,
    formatDayClock,
    formatDuration,
    formatTokens,
    singleLine,
    spansMultipleDays,
  } from "./lib/format";
  import { MIN_TRACK_PX } from "./lib/table-grid";
  import { modelName, providerMark } from "./lib/provider";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { turnHostValue, type TurnHostChoice } from "./lib/turn-hosts";
  import type { TurnUserChoice } from "./lib/turn-users";
  import { turnStatusMark } from "./lib/turn-status";
  import InsightsPill from "./InsightsPill.svelte";
  import HostRowContent from "../servers/HostRowContent.svelte";
  import TurnStatusFilters from "./TurnStatusFilters.svelte";
  import TurnStatusMark from "./TurnStatusMark.svelte";
  import type { MetricsTurnStatusCounts, TurnFlag } from "@solus/contracts/observability-types";
  import { flagChoice, flagColor, flagTitle } from "./lib/turn-flags";
  import {
    groupBySession,
    isRunningTurn,
    p95Duration,
    sessionCellLabel,
    withStatus,
    type TurnRow,
    type TurnSort,
    type TurnSortKey,
    type TurnStatusFilter,
  } from "./lib/turn-rows";

  interface Props {
    rows: TurnRow[];
    sort: TurnSort;
    onSortChange: (sort: TurnSort) => void;
    statusFilter: TurnStatusFilter | null;
    statusCounts?: MetricsTurnStatusCounts;
    onStatusFilterChange: (status: TurnStatusFilter | null) => void;
    grouped: boolean;
    onGroupedChange: (grouped: boolean) => void;
    selectedTraceId: string | null;
    pointedTraceId: string | null;
    onPoint: (traceId: string | null) => void;
    onOpenTurn: (row: TurnRow) => void;
    onOpenSession?: (sessionId: string) => void;
    sessionName?: (sessionId: string) => string | null;
    flags?: ReadonlyMap<string, TurnFlag>;
    emptyHint: string;
    totalRows?: number;
    pageIndex?: number;
    pageSize?: number;
    onPageChange?: (pageIndex: number) => void;
    onPageSizeChange?: (pageSize: number) => void;
    rowsLoading?: boolean;
    fullP95DurationMs?: number | null;
    search?: string;
    onSearchChange?: (search: string) => void;
    hostLabel: (row: TurnRow) => string;
    showUser?: boolean;
    hostChoices?: TurnHostChoice[];
    hostFilterLabel?: string;
    hostFilter?: string | null;
    onHostFilterChange?: (hostId: string | null | undefined) => void;
    userChoices?: TurnUserChoice[];
    userFilter?: string | null;
    onUserFilterChange?: (userId: string | undefined) => void;
    pulling?: boolean;
    pullError?: string | null;
  }

  let {
    rows,
    sort,
    onSortChange,
    statusFilter,
    statusCounts,
    onStatusFilterChange,
    grouped,
    onGroupedChange,
    selectedTraceId,
    pointedTraceId,
    onPoint,
    onOpenTurn,
    onOpenSession,
    sessionName,
    flags,
    emptyHint,
    totalRows,
    pageIndex,
    pageSize,
    onPageChange,
    onPageSizeChange,
    rowsLoading = false,
    fullP95DurationMs,
    search,
    onSearchChange,
    hostLabel,
    showUser = false,
    hostChoices = [],
    hostFilterLabel,
    hostFilter,
    onHostFilterChange,
    userChoices = [],
    userFilter,
    onUserFilterChange,
    pulling = false,
    pullError = null,
  }: Props = $props();

  const hostValue = $derived(turnHostValue(hostFilter));
  const activeHost = $derived(hostChoices.find((choice) => choice.value === hostValue));
  const activeUser = $derived(userChoices.find((choice) => choice.id === userFilter));

  const serverPaged = $derived(totalRows !== undefined);

  let collapsed = $state<Record<string, boolean>>({});
  let listElement = $state<HTMLElement | null>(null);
  $effect(() => {
    const traceId = selectedTraceId;
    if (!listElement || !traceId) return;
    listElement
      .querySelector<HTMLElement>(`[data-trace-row="${CSS.escape(traceId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });
  let rowMenu = $state<{
    x: number;
    y: number;
    cell: CellContext;
    row: TurnRow;
  } | null>(null);
  const statusRows = $derived(withStatus(rows, statusFilter));
  const p95 = $derived(
    fullP95DurationMs !== undefined ? fullP95DurationMs : p95Duration(rows),
  );

  const spansDays = $derived(
    spansMultipleDays(rows.map((row) => row.startedAt)),
  );

  const HEADS: { key: TurnSortKey; label: string; align: "start" | "end" }[] = [
    { key: "startedAt", label: "Time", align: "start" },
    { key: "prompt", label: "Prompt", align: "start" },
    { key: "sessionId", label: "Session", align: "start" },
    { key: "user", label: "Member", align: "start" },
    { key: "model", label: "Model", align: "start" },
    { key: "host", label: "Host", align: "start" },
    { key: "durationMs", label: "Duration", align: "end" },
    { key: "costUsd", label: "Cost", align: "end" },
    { key: "tokens", label: "Tokens", align: "end" },
  ];
  const WIDTHS = {
    startedAt: 136,
    prompt: 360,
    sessionId: 208,
    model: 152,
    host: 140,
    user: 180,
    durationMs: 104,
    costUsd: 92,
    tokens: 96,
  } satisfies Record<TurnSortKey, number>;

  function trackStyle(key: TurnSortKey, sizePx: number): string {
    return key === "prompt" && !isColumnResized(dataTable, "prompt")
      ? `min-width:${sizePx}px;width:100%;max-width:0`
      : `width:${sizePx}px;min-width:${sizePx}px;max-width:${sizePx}px`;
  }

  const columnHelper = createColumnHelper<InsightsTableFeatures, TurnRow>();
  const columns = columnHelper.columns([
    columnHelper.accessor("startedAt", {
      id: "startedAt",
      header: "Time",
      sortDescFirst: true,
      size: WIDTHS.startedAt,
      minSize: MIN_TRACK_PX,
    }),
    columnHelper.accessor("prompt", {
      id: "prompt",
      header: "Prompt",
      sortDescFirst: true,
      size: WIDTHS.prompt,
      minSize: 200,
    }),
    columnHelper.accessor((row) => row.sessionId ?? undefined, {
      id: "sessionId",
      header: "Session",
      sortDescFirst: true,
      sortUndefined: "last",
      size: WIDTHS.sessionId,
      minSize: MIN_TRACK_PX,
    }),
    ...(untrack(() => showUser)
      ? [
          columnHelper.accessor((row) => row.userEmail ?? undefined, {
            id: "user",
            header: "Member",
            sortDescFirst: false,
            sortUndefined: "last",
            size: WIDTHS.user,
            minSize: MIN_TRACK_PX,
          }),
        ]
      : []),
    columnHelper.accessor((row) => row.model ?? undefined, {
      id: "model",
      header: "Model",
      sortDescFirst: true,
      sortUndefined: "last",
      size: WIDTHS.model,
      minSize: MIN_TRACK_PX,
    }),
    columnHelper.accessor((row) => row.hostname ?? undefined, {
      id: "host",
      header: "Host",
      sortDescFirst: false,
      sortUndefined: "last",
      size: WIDTHS.host,
      minSize: MIN_TRACK_PX,
    }),
    columnHelper.accessor((row) => row.durationMs ?? undefined, {
      id: "durationMs",
      header: "Duration",
      sortDescFirst: true,
      sortUndefined: "last",
      size: WIDTHS.durationMs,
      minSize: MIN_TRACK_PX,
    }),
    columnHelper.accessor((row) => row.costUsd ?? undefined, {
      id: "costUsd",
      header: "Cost",
      sortDescFirst: true,
      sortUndefined: "last",
      size: WIDTHS.costUsd,
      minSize: MIN_TRACK_PX,
    }),
    columnHelper.accessor(
      (row) =>
        row.inputTokens == null && row.outputTokens == null
          ? undefined
          : (row.inputTokens ?? 0) + (row.outputTokens ?? 0),
      {
        id: "tokens",
        header: "Tokens",
        sortDescFirst: true,
        sortUndefined: "last",
        size: WIDTHS.tokens,
        minSize: MIN_TRACK_PX,
      },
    ),
  ]);

  const dataTable = createTable({
    features: insightsTableFeatures,
    get data() {
      return statusRows;
    },
    columns,
    get manualPagination() {
      return serverPaged;
    },
    get manualSorting() {
      return serverPaged;
    },
    get rowCount() {
      return totalRows;
    },
    state: {
      get sorting(): SortingState {
        return [{ id: sort.key, desc: sort.dir === "desc" }];
      },
    },
    enableSortingRemoval: false,
    onSortingChange: (updater) => {
      const next = functionalUpdate(updater, [
        { id: sort.key, desc: sort.dir === "desc" },
      ]);
      const first = next[0];
      const matchingHead = first
        ? HEADS.find((head) => head.key === first.id)
        : undefined;
      if (first && matchingHead) {
        onSortChange({
          key: matchingHead.key,
          dir: first.desc ? "desc" : "asc",
        });
      }
    },
    columnResizeMode: "onChange",
    initialState: {
      pagination: { pageIndex: 0, pageSize: untrack(() => serverPaged) ? 100 : 25 },
      columnVisibility: { host: untrack(() => showUser) },
    },
  });

  const filteredSortedRows = $derived(
    dataTable.getSortedRowModel().rows.map((row) => row.original),
  );
  const pageRows = $derived(
    dataTable.getRowModel().rows.map((row) => row.original),
  );
  const groups = $derived(grouped ? groupBySession(filteredSortedRows) : []);

  function head(columnId: string): (typeof HEADS)[number] {
    return HEADS.find((candidate) => candidate.key === columnId) ?? HEADS[0];
  }

  function activate(row: TurnRow): void {
    if (hasTextSelection()) return;
    onOpenTurn(row);
  }

  function openRowMenu(event: MouseEvent, row: TurnRow): void {
    event.preventDefault();
    event.stopPropagation();
    rowMenu = {
      x: event.clientX,
      y: event.clientY,
      cell: cellContextFrom(event),
      row,
    };
  }

  function rowMenuActions(row: TurnRow): { label: string; run: () => void }[] {
    const actions = [{ label: "Open turn", run: () => onOpenTurn(row) }];
    const sessionId = row.sessionId;
    const openSession = onOpenSession;
    if (sessionId && openSession) {
      actions.push({
        label: "Open session",
        run: () => openSession(sessionId),
      });
    }
    return actions;
  }

  function hideMenuColumn(columnId: string | null): (() => void) | undefined {
    if (!columnId) return undefined;
    const column = dataTable.getColumn(columnId);
    if (!column?.getCanHide()) return undefined;
    return () => column.toggleVisibility(false);
  }

  function moveFocus(event: KeyboardEvent): void {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (!(event.target instanceof HTMLElement) || event.target.dataset.traceRow === undefined) return;
    const turnRows = [...(listElement?.querySelectorAll<HTMLElement>("[data-trace-row]") ?? [])];
    const next = turnRows[turnRows.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  function isSlow(row: TurnRow): boolean {
    return p95 != null && row.durationMs != null && row.durationMs >= p95;
  }
</script>

{#snippet hostMenu(change: (hostId: string | null | undefined) => void)}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <InsightsPill {...props} class="max-w-48" aria-label="Filter by host">
          <span class="truncate">{activeHost?.label ?? hostFilterLabel ?? "All hosts"}</span>
          <CaretDownIcon class="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
        </InsightsPill>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-56">
      <DropdownMenu.RadioGroup
        value={hostValue}
        onValueChange={(value) => change(hostChoices.find((choice) => choice.value === value)?.hostId)}
      >
        {#each hostChoices as choice (choice.value)}
          <DropdownMenu.RadioItem value={choice.value}>
            {#if choice.row}
              <HostRowContent row={choice.row} />
            {:else}
              <span class="min-w-0 flex-1 truncate">{choice.label}</span>
            {/if}
            {#if choice.count !== null}<span class="text-muted-foreground tabular-nums">{choice.count}</span>{/if}
          </DropdownMenu.RadioItem>
        {/each}
      </DropdownMenu.RadioGroup>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

{#snippet userMenu(change: (userId: string | undefined) => void)}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <InsightsPill {...props} class="max-w-48" aria-label="Filter by member">
          <span class="truncate">{activeUser?.label ?? "All members"}</span>
          <CaretDownIcon class="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
        </InsightsPill>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-64">
      <DropdownMenu.RadioGroup value={userFilter ?? ""} onValueChange={(value) => change(value || undefined)}>
        <DropdownMenu.RadioItem value="">All members</DropdownMenu.RadioItem>
        {#each userChoices as choice (choice.id)}
          <DropdownMenu.RadioItem value={choice.id}>
            <span class="min-w-0 flex-1 truncate">{choice.label}</span>
            <span class="text-muted-foreground tabular-nums">{choice.count}</span>
          </DropdownMenu.RadioItem>
        {/each}
      </DropdownMenu.RadioGroup>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

{#snippet groupToggle()}
  <InsightsPill pressed={grouped} aria-pressed={grouped} onclick={() => onGroupedChange(!grouped)}>
    <StackSimpleIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
    <span class="hidden sm:inline">Group by session</span>
  </InsightsPill>
{/snippet}

{#snippet turnCell(row: TurnRow, columnId: string, indent: number)}
  {#if columnId === "startedAt"}
    {@const mark = turnStatusMark(row)}
    <span class="flex min-w-0 items-center gap-2" style="padding-left:{indent}px">
      <span class="flex w-4 shrink-0 justify-center">
        {#if mark}<TurnStatusMark {mark} />{/if}
      </span>
      <span class="truncate text-insights-table tabular-nums text-muted-foreground">
        {spansDays ? formatDayClock(row.startedAt) : formatClock(row.startedAt)}
      </span>
    </span>
  {:else if columnId === "prompt"}
    {@const flag = flags?.get(row.traceId)}
    <span class="flex min-w-0 items-center gap-2">
      <span class="truncate text-insights-table" title={row.prompt}
        >{singleLine(row.prompt) || "—"}</span
      >
      {#if flag}
        {@const choice = flagChoice(flag.kind)}
        <span
          class="flex shrink-0 items-center gap-1 text-insights-table"
          style="color:{flagColor(flag.kind)}"
          title={flagTitle(flag.kind, flag.note)}
        >
          <choice.icon class="size-3.5" aria-hidden="true" />
          {choice.short}
        </span>
      {/if}
    </span>
  {:else if columnId === "sessionId"}
    {#if grouped}
      <span></span>
    {:else}
      {@const label = sessionCellLabel(row, row.sessionId ? (sessionName?.(row.sessionId) ?? null) : null)}
      <span class="flex min-w-0 items-center gap-1">
        <span
          class="min-w-0 truncate text-insights-table text-muted-foreground {label.isId
            ? 'font-mono'
            : ''}"
          title={row.sessionId ?? undefined}
          >{label.text}</span
        >
        {#if row.sessionId && onOpenSession}
          {@const sessionId = row.sessionId}
          {@const openSession = onOpenSession}
          <button
            type="button"
            class="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground opacity-0 transition-colors group-hover/turn:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--primary) pointer-coarse:opacity-100"
            title="Open the session"
            aria-label="Open the session"
            onclick={(event) => {
              event.stopPropagation();
              openSession(sessionId);
            }}><SessionIcon class="size-3" aria-hidden="true" /></button
          >
        {/if}
      </span>
    {/if}
  {:else if columnId === "model"}
    <span class="flex min-w-0 items-center gap-1.5" title={row.model ?? undefined}>
      <span class="flex w-4.5 shrink-0 justify-center"><ProviderMark mark={providerMark(row.provider)} size={12} /></span>
      <span class="truncate text-insights-table text-muted-foreground"
        >{modelName(row.provider, row.model) ?? "—"}</span
      >
    </span>
  {:else if columnId === "host"}
    <span class="block truncate text-insights-table text-muted-foreground" title={row.hostname ?? undefined}
      >{hostLabel(row)}</span
    >
  {:else if columnId === "user"}
    <span class="block truncate text-insights-table text-muted-foreground" title={row.userEmail ?? undefined}
      >{row.userEmail ?? "—"}</span
    >
  {:else if columnId === "durationMs"}
    {#if isRunningTurn(row)}
      <span class="block text-right text-insights-table text-muted-foreground">Running</span>
    {:else}
      {@const slow = isSlow(row)}
      <span
        class="block text-right text-insights-table tabular-nums {row.durationMs == null ? 'text-muted-foreground' : slow ? 'font-semibold' : ''}"
        title={slow ? "Slower than 95% of turns in this range" : undefined}>{formatDuration(row.durationMs)}</span
      >
    {/if}
  {:else if columnId === "costUsd"}
    <span class="block text-right text-insights-table tabular-nums {row.costUsd == null ? 'text-muted-foreground' : ''}"
      >{formatCost(row.costUsd)}</span
    >
  {:else if columnId === "tokens"}
    {@const tokens = row.inputTokens == null && row.outputTokens == null ? null : (row.inputTokens ?? 0) + (row.outputTokens ?? 0)}
    <span class="block text-right text-insights-table tabular-nums {tokens == null ? 'text-muted-foreground' : ''}"
      >{formatTokens(tokens)}</span
    >
  {/if}
{/snippet}

{#snippet turnRow(row: TurnRow, indent: number)}
  {@const current = row.traceId === selectedTraceId}
  <Table.Row
    class="group/turn h-9 cursor-pointer border-0 bg-transparent outline-none hover:bg-transparent pointer-coarse:h-11 [&+&>td]:bg-none [&>td]:transition-colors [&>td:first-child]:rounded-l-lg [&>td:last-child]:rounded-r-lg {current
      ? '[&>td]:bg-[var(--wash-3)]'
      : row.traceId === pointedTraceId
        ? '[&>td]:bg-[var(--wash-2)]'
        : 'focus-visible:[&>td]:bg-[var(--wash-2)]'}"
    data-trace-row={row.traceId}
    aria-current={current ? "true" : undefined}
    tabindex={0}
    onpointerenter={() => onPoint(row.traceId)}
    onfocus={() => onPoint(row.traceId)}
    onclick={() => activate(row)}
    oncontextmenu={(event) => openRowMenu(event, row)}
    onkeydown={(event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onOpenTurn(row);
      }
    }}
  >
    {#each dataTable.getVisibleLeafColumns() as column (column.id)}
      <Table.Cell
        class="overflow-hidden px-3 py-0"
        style={trackStyle(head(column.id).key, column.getSize())}
        data-column-id={column.id}
        data-column-label={head(column.id).label}
        >{@render turnCell(row, column.id, indent)}</Table.Cell
      >
    {/each}
  </Table.Row>
{/snippet}

<section
  class="flex min-h-35 flex-1 flex-col overflow-hidden"
  aria-label={grouped ? "Sessions" : "Turns"}
>
  <header class="relative flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-2 py-1.5">
    <DataTableToolbar
      table={dataTable}
      filterPlaceholder="Filter turns"
      value={search}
      onValueChange={onSearchChange}
    />
    {#if statusCounts}<TurnStatusFilters counts={statusCounts} value={statusFilter} onChange={onStatusFilterChange} />{/if}
    {#if grouped}
      <span class="text-insights-chrome tabular-nums text-muted-foreground">{groups.length} {groups.length === 1 ? "session" : "sessions"} on this page</span>
    {/if}
    {#if pulling}
      <span class="flex min-w-0 items-center gap-1.5 text-insights-chrome text-muted-foreground" role="status">
        <FetchIcon class="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        Checking for synced turns
      </span>
    {:else if pullError}
      <span class="shrink-0 text-insights-chrome text-muted-foreground" title={pullError}>Other hosts did not answer</span>
    {/if}
    <span class="flex-1"></span>
    {#if (hostChoices.length > 2 || hostFilter !== undefined) && onHostFilterChange}
      {@render hostMenu(onHostFilterChange)}
    {/if}
    {#if onUserFilterChange && (userChoices.length > 0 || activeUser)}
      {@render userMenu(onUserFilterChange)}
    {/if}
    {@render groupToggle()}
    <DataTableColumnsMenu table={dataTable} />
  </header>

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="min-h-0 flex-1 overflow-auto" data-sb bind:this={listElement} onkeydown={moveFocus} onpointerleave={() => onPoint(null)}>
    <Table.Root
      containerClass="overflow-visible rounded-none border-0 bg-transparent shadow-none dark:bg-transparent"
      class="min-w-full border-separate border-spacing-0 [&_td]:bg-none"
    >
      <Table.Header
        class="sticky top-0 z-10 bg-background shadow-[0_1px_0_var(--hairline-strong)]"
      >
        {#each dataTable.getHeaderGroups() as headerGroup (headerGroup.id)}
          <Table.Row
            class="border-0 bg-transparent hover:bg-transparent"
          >
            {#each headerGroup.headers as header (header.id)}
              {@const definition = head(header.column.id)}
              {@const sorted = header.column.getIsSorted()}
              <Table.Head
                colspan={header.colSpan}
                class="group/head relative h-9 px-3 text-insights-table font-normal tracking-normal normal-case text-muted-foreground {definition.key === 'startedAt' ? 'pl-9' : ''}"
                style="{trackStyle(
                  definition.key,
                  header.getSize(),
                )};text-align:{definition.align === 'end' ? 'right' : 'left'}"
                aria-sort={sorted === "asc"
                  ? "ascending"
                  : sorted === "desc"
                    ? "descending"
                    : "none"}
              >
                <button
                  type="button"
                  class="group/sort flex h-9 w-full cursor-pointer items-center gap-1 outline-none transition-colors hover:text-foreground focus-visible:text-foreground {sorted
                    ? 'text-foreground'
                    : ''}"
                  class:flex-row-reverse={definition.align === "end"}
                  onclick={header.column.getToggleSortingHandler()}
                >
                  <span class="truncate">{definition.label}</span>
                  <DataTableSortIcon direction={sorted} />
                </button>
                <DataTableResizeHandle
                  columnLabel={definition.label}
                  active={header.column.getIsResizing()}
                  onStart={(event, renderedWidthPx) => {
                    seedColumnSize(dataTable, definition.key, renderedWidthPx);
                    header.getResizeHandler()(event);
                  }}
                  onNudge={(delta) =>
                    nudgeColumnSize(dataTable, definition.key, delta)}
                  onReset={() => resetColumnSize(dataTable, definition.key)}
                />
              </Table.Head>
            {/each}
          </Table.Row>
        {/each}
      </Table.Header>
      <Table.Body
        class={["select-text motion-safe:transition-opacity", rowsLoading && "opacity-60"]}
        aria-busy={rowsLoading}
      >
        {#if grouped}
          {#each groups as group (group.sessionId)}
            {@const open = collapsed[group.sessionId] !== true}
            <Table.Row
              class="h-9 cursor-pointer border-0 bg-transparent outline-none hover:bg-transparent pointer-coarse:h-11 [&+&>td]:bg-none [&>td]:transition-colors hover:[&>td]:bg-[var(--wash-1)] focus-visible:[&>td]:bg-[var(--wash-2)] [&>td:first-child]:rounded-l-lg [&>td:last-child]:rounded-r-lg"
              tabindex={0}
              aria-expanded={open}
              onclick={() => (collapsed[group.sessionId] = open)}
            >
              {#each dataTable.getVisibleLeafColumns() as column (column.id)}
                <Table.Cell
                  class="overflow-hidden px-3 py-0 text-insights-table"
                  style={trackStyle(head(column.id).key, column.getSize())}
                  data-column-id={column.id}
                  data-column-label={head(column.id).label}
                >
                  {#if column.id === "startedAt"}
                    <span class="flex items-center gap-1.5 tabular-nums">
                      <CaretRightIcon
                        class="size-2.5 opacity-70 transition-transform duration-150 motion-reduce:transition-none"
                        weight="bold"
                        style="transform:rotate({open ? 90 : 0}deg)"
                      />
                      {group.turns.length}
                      {group.turns.length === 1 ? "turn" : "turns"}
                    </span>
                  {:else if column.id === "prompt"}
                    <span class="block truncate text-insights-table font-medium"
                      >{singleLine(group.firstPrompt)}</span
                    >
                  {:else if column.id === "sessionId"}
                    <span class="block truncate" title={group.sessionId}
                      >{sessionCellLabel(group, sessionName?.(group.sessionId) ?? null).text}</span
                    >
                  {:else if column.id === "durationMs"}
                    <span class="block text-right tabular-nums"
                      >{formatDuration(group.totalDurationMs)}</span
                    >
                  {:else if column.id === "costUsd"}
                    <span class="block text-right tabular-nums"
                      >{formatCost(group.totalCostUsd)}</span
                    >
                  {/if}
                </Table.Cell>
              {/each}
            </Table.Row>
            {#if open}
              {#each group.turns as row (row.traceId)}
                {@render turnRow(row, 14)}
              {/each}
            {/if}
          {/each}
        {:else}
          {#each pageRows as row (row.traceId)}
            {@render turnRow(row, 0)}
          {/each}
        {/if}

        {#if filteredSortedRows.length === 0}
          <Table.Row class="border-0 hover:bg-transparent">
            <Table.Cell
              colspan={Math.max(1, dataTable.getVisibleLeafColumns().length)}
              class="p-0"
            >
              <DataTableEmptyState
                filtered={statusRows.length > 0}
                title={statusRows.length === 0
                  ? "No turns in this result"
                  : "No matching turns"}
                description={statusRows.length === 0
                  ? emptyHint
                  : "Change or clear the table filter to see more turns."}
              />
            </Table.Cell>
          </Table.Row>
        {/if}
      </Table.Body>
    </Table.Root>
  </div>
  {#if !grouped || serverPaged}
    <DataTablePagination
      table={dataTable}
      {totalRows}
      {pageIndex}
      {pageSize}
      {onPageChange}
      {onPageSizeChange}
    />
  {/if}

  {#if rowMenu}
    {@const menu = rowMenu}
    <DataTableContextMenu
      x={menu.x}
      y={menu.y}
      cell={menu.cell}
      insightsId={menu.row.traceId}
      actions={rowMenuActions(menu.row)}
      onHideColumn={hideMenuColumn(menu.cell.columnId)}
      onResetWidths={() => dataTable.resetColumnSizing()}
      onClose={() => (rowMenu = null)}
    />
  {/if}
</section>
