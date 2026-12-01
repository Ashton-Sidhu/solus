<script lang="ts">
  import { Search as SearchIcon } from "@lucide/svelte";
  import { onMount, untrack } from "svelte";
  import { getWorkspaceContext, hosts, serversStore } from "../../../contexts";
  import { requestInputFocus } from "../../../lib/inputFocus";
  import { useKeybinding, useScope } from "../../../lib/keybindings/use-keybinding.svelte";
  import { Button } from "../../ui/button";
  import TimeRangePicker from "../TimeRangePicker.svelte";
  import {
    chartBars,
    choiceLabel,
    figures,
    isStatusFilter,
    ORGANIZATION_PAGE_SIZE,
    pageRange,
    STATUS_CHOICES,
  } from "../lib/organization-insights";
  import { organizationInsightsStore as store } from "../organization-insights.store.svelte";
  import FilterChip from "./FilterChip.svelte";
  import ScopeMenu from "./ScopeMenu.svelte";
  import ScopeRail from "./ScopeRail.svelte";
  import TracePage from "./TracePage.svelte";
  import TurnSheet from "./TurnSheet.svelte";
  import TurnsChart from "./TurnsChart.svelte";
  import TurnTable from "./TurnTable.svelte";

  /**
   * Insights in an organization's scope (docs/insights.md): every member's turns
   * from every host that sends Insights, read from Solus Cloud by an owner. The
   * list, a turn in a sheet over it, and a turn's own trace page. The queries are
   * fixed; the SQL console and saved questions stay with This machine.
   */
  interface Props {
    organizationId: string;
    /** With `traceId`, the turn whose trace page is open. */
    hostId: string | null;
    traceId: string | null;
  }

  let { organizationId, hostId, traceId }: Props = $props();

  const workspace = getWorkspaceContext();
  const open = $derived(workspace.router.at("insights"));
  const organizationName = $derived(store.nameOf(organizationId) ?? "Organization");
  const machineName = $derived(serversStore.servers.find((server) => server.id === hosts.runOn?.id)?.label ?? null);
  const tracePage = $derived(hostId && traceId ? { hostId, traceId } : null);
  /** The instant the window was read at, so "today" agrees with the bars. */
  const now = $derived(store.window.to || Date.now());

  onMount(() => void store.loadOrganizations());

  // The route names the organization; a different one is read from its default view.
  $effect(() => {
    const id = organizationId;
    untrack(() => void store.open(id));
  });

  // A trace page reads its turn; a turn read once is kept.
  $effect(() => {
    const page = tracePage;
    if (page) untrack(() => void store.readTrace(page.hostId, page.traceId));
  });

  const summary = $derived(store.summary);
  const bars = $derived(summary ? chartBars(summary.volume, store.buckets, store.window.to) : []);
  const filtered = $derived(Boolean(store.statusFilter || store.hostId || store.userId || store.model || store.search.trim()));
  const sheetRow = $derived(
    store.openTurn ? (store.page?.rows.find((row) => row.hostId === store.openTurn?.hostId && row.traceId === store.openTurn?.traceId) ?? null) : null,
  );

  function showMachine(): void {
    workspace.openInsights();
  }

  function showOrganization(id: string): void {
    store.closeSheet();
    workspace.openOrganizationInsights(id);
  }

  function openTrace(): void {
    const turn = store.openTurn;
    if (!turn) return;
    store.closeSheet();
    workspace.openOrganizationInsightsTurn(organizationId, turn.hostId, turn.traceId);
  }

  useScope("insights", { active: () => open });
  // Esc walks back one step: the sheet, then the trace page, then the page.
  useKeybinding(
    "insights.close",
    () => {
      if (store.openTurn) store.closeSheet();
      else if (tracePage) workspace.openOrganizationInsights(organizationId);
      else {
        workspace.router.close("insights");
        requestInputFocus();
      }
    },
    { enabled: () => open },
  );
  useKeybinding("insights.refresh", () => void store.refresh(), { enabled: () => open });
</script>

<div class="@container relative flex h-full w-full overflow-hidden bg-background text-foreground">
  <div class="flex min-h-0 flex-1 gap-10 overflow-y-auto pt-10 pr-12 pb-10 pl-8 @max-[48rem]:gap-0 @max-[48rem]:px-5" data-sb>
    <div class="contents @max-[48rem]:hidden">
      <ScopeRail
        organizations={store.organizations ?? []}
        currentOrganizationId={organizationId}
        onMachine={showMachine}
        onOrganization={showOrganization}
      />
    </div>

    <main class="mx-auto flex w-full max-w-[96rem] min-w-0 flex-1 flex-col">
      {#if tracePage}
        <TracePage
          {organizationName}
          traceId={tracePage.traceId}
          read={store.traceFor(tracePage.hostId, tracePage.traceId)}
          {now}
          onInsights={showMachine}
          onOrganization={() => workspace.openOrganizationInsights(organizationId)}
          onTranscript={() => store.openSheet(tracePage.hostId, tracePage.traceId, "transcript")}
        />
      {:else}
        <header class="flex items-end justify-between gap-6 @max-[48rem]:flex-col @max-[48rem]:items-stretch">
          <div class="flex min-w-0 flex-col gap-1.5">
            <div class="flex items-center gap-2">
              <span class="text-[12px] leading-4 text-muted-foreground">Insights · Organization</span>
              <span class="hidden @max-[48rem]:block">
                <ScopeMenu
                  organizations={store.organizations ?? []}
                  currentOrganizationId={organizationId}
                  {machineName}
                  onMachine={showMachine}
                  onOrganization={showOrganization}
                />
              </span>
            </div>
            <h1 class="truncate text-[28px] leading-8.5 font-semibold tracking-[-0.02em] text-foreground">{organizationName}</h1>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <label class="flex h-8 w-60 min-w-0 items-center gap-2 rounded-md border border-border px-3 focus-within:ring-2 focus-within:ring-ring @max-[48rem]:w-auto @max-[48rem]:flex-1">
              <SearchIcon class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                class="min-w-0 flex-1 bg-transparent text-[13px] leading-4 text-foreground outline-none placeholder:text-muted-foreground"
                placeholder="Search prompts"
                aria-label="Search prompts"
                value={store.search}
                oninput={(event) => store.setSearch(event.currentTarget.value)}
              />
            </label>
            <TimeRangePicker range={store.range} onRangeChange={(range) => void store.setRange(range)} />
          </div>
        </header>

        <div class="flex flex-wrap items-center gap-1.5 pt-4">
          <FilterChip
            allLabel="All members"
            ariaLabel="Filter by member"
            choices={(summary?.users ?? []).map((choice) => ({ value: choice.id, label: choiceLabel(choice, "member"), count: choice.count }))}
            value={store.userId}
            onChange={(value) => void store.setMember(value)}
          />
          <FilterChip
            allLabel="All hosts"
            ariaLabel="Filter by host"
            choices={(summary?.hosts ?? []).map((choice) => ({ value: choice.id, label: choiceLabel(choice, "host"), count: choice.count }))}
            value={store.hostId}
            onChange={(value) => void store.setHost(value)}
          />
          <FilterChip
            allLabel="Any status"
            ariaLabel="Filter by status"
            choices={STATUS_CHOICES.map((choice) => ({ value: choice.value, label: choice.label, count: summary?.statusCounts[choice.value] }))}
            value={store.statusFilter}
            onChange={(value) => void store.setStatusFilter(isStatusFilter(value) ? value : null)}
          />
          <FilterChip
            allLabel="All models"
            ariaLabel="Filter by model"
            choices={(summary?.models ?? []).map((choice) => ({ value: choice.id, label: choiceLabel(choice, "model"), count: choice.count }))}
            value={store.model}
            onChange={(value) => void store.setModel(value)}
          />
        </div>

        {#if store.status === "signed-out" || store.status === "forbidden"}
          <p class="py-16 text-center text-[13px] text-muted-foreground" role="alert">{store.errorMessage}</p>
        {:else if !summary}
          {#if store.status === "offline" || store.status === "error"}
            <div class="flex flex-col items-center gap-3 py-16" role="alert">
              <p class="text-[13px] text-muted-foreground">{store.errorMessage}</p>
              <Button variant="outline" size="sm" onclick={() => void store.refresh()}>Try again</Button>
            </div>
          {:else}
            <p class="py-16 text-center text-[13px] text-muted-foreground" aria-live="polite">Reading {organizationName}’s turns…</p>
          {/if}
        {:else}
          {#if store.status === "offline" || store.status === "error"}
            <div class="mt-4 flex items-center justify-between gap-3 rounded-md bg-(--wash-2) px-3 py-2 text-[12px] text-(--solus-text-secondary)" role="alert">
              <span>{store.errorMessage} These are the last turns read.</span>
              <Button variant="ghost" size="xs" onclick={() => void store.refresh()}>Try again</Button>
            </div>
          {/if}

          <dl class="flex flex-wrap gap-x-14 gap-y-4 border-b border-(--hairline-strong) pt-8 pb-5 @max-[48rem]:gap-x-8">
            {#each figures(summary) as figure (figure.label)}
              <div class="flex flex-col gap-1">
                <dt class="text-[12px] leading-4 text-muted-foreground">{figure.label}</dt>
                <dd class={["text-[24px] leading-7.5 font-medium tracking-[-0.01em] tabular-nums", figure.isFailure ? "text-(--failure)" : "text-foreground"]}>
                  {figure.value}
                  {#if figure.detail}<span class="text-[13px] font-normal text-muted-foreground">{figure.detail}</span>{/if}
                </dd>
              </div>
            {/each}
          </dl>

          <TurnsChart {bars} unit={store.buckets.unit} />

          <div class={["flex flex-col pt-7 transition-opacity", store.pageLoading && "opacity-60"]} aria-busy={store.pageLoading}>
            {#if summary.totalRows === 0}
              <p class="py-12 text-center text-[13px] text-muted-foreground">
                {filtered ? "No turns match these filters." : "No member sent Insights in this window."}
              </p>
            {:else if store.page}
              <TurnTable
                rows={store.page.rows}
                openTraceId={store.openTurn?.traceId ?? null}
                {now}
                onOpen={(row) => store.openSheet(row.hostId, row.traceId)}
              />
              {#if summary.totalRows > ORGANIZATION_PAGE_SIZE}
                <div class="flex items-center justify-end gap-2 pt-3 text-[12px] text-muted-foreground">
                  <span class="tabular-nums">{pageRange(store.pageIndex, ORGANIZATION_PAGE_SIZE, summary.totalRows)}</span>
                  <Button variant="ghost" size="xs" disabled={store.pageIndex === 0} onclick={() => void store.setPage(store.pageIndex - 1)}>Previous</Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={(store.pageIndex + 1) * ORGANIZATION_PAGE_SIZE >= summary.totalRows}
                    onclick={() => void store.setPage(store.pageIndex + 1)}>Next</Button
                  >
                </div>
              {/if}
            {/if}
          </div>
        {/if}
      {/if}
    </main>
  </div>

  {#if store.openTurn}
    {@const turn = store.openTurn}
    <TurnSheet
      row={sheetRow}
      read={store.traceFor(turn.hostId, turn.traceId)}
      tab={turn.tab}
      {now}
      onTab={(tab) => store.openSheet(turn.hostId, turn.traceId, tab)}
      onOpenTrace={openTrace}
      onClose={() => store.closeSheet()}
    />
  {/if}
</div>
