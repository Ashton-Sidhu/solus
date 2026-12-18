<script lang="ts">
  import { untrack } from "svelte";
  import { costInsightsStore as store } from "./cost-insights.store.svelte";
  import { formatDay, formatPercent } from "./lib/format";
  import { formatSpend, periodWords, spendChange, STEP_HEADING } from "./lib/spend";
  import type { TimeRange } from "./lib/time-range";
  import CostSkeleton from "./CostSkeleton.svelte";
  import LeadFigure from "./LeadFigure.svelte";
  import PageHeadline from "./PageHeadline.svelte";
  import ProviderSpendList from "./ProviderSpendList.svelte";
  import ReadFailure from "./ReadFailure.svelte";
  import SpendBreakdown from "./SpendBreakdown.svelte";
  import SpendChart from "./SpendChart.svelte";

  interface Props {
    serverId: string | null;
    range: TimeRange;
    onOpenTurn: (traceId: string) => void;
    onShowCostliest: () => void;
  }

  let { serverId, range, onOpenTurn, onShowCostliest }: Props = $props();

  $effect(() => {
    const host = serverId;
    const period = range;
    untrack(() => store.open(host, period));
  });
  $effect(() => store.watchTurns());

  const report = $derived(store.report);
</script>

{#if store.error}
  <ReadFailure message={store.error} onRetry={() => void store.refresh()} />
{/if}

<div class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2.5 pt-2 pb-8" aria-busy={store.loading}>
  {#if !report}
    {#if store.loading}<CostSkeleton />{/if}
  {:else if report.total.costUsd === 0}
    <PageHeadline title="No cost was recorded in this period." detail="Make the period longer to see more." />
  {:else}
    <div class="grid grid-cols-1 gap-x-14 gap-y-8 @min-[58rem]:grid-cols-[15.5rem_minmax(0,1fr)]">
      <div class="flex min-w-0 flex-col gap-8 self-start @min-[58rem]:sticky @min-[58rem]:top-0">
        <LeadFigure figure={formatSpend(report.total.costUsd)} label="Cost of {periodWords(report.range)}">
          <p title="Your plans can cover part of it">{report.total.turns.toLocaleString()} {report.total.turns === 1 ? "turn" : "turns"}, at API prices</p>
          {#if report.before}<p>{spendChange(report.total.costUsd, report.before.costUsd, report.range)}</p>{/if}
        </LeadFigure>
        {#if report.providers.length > 1}<ProviderSpendList providers={report.providers} />{/if}
        {#if report.cache}
          <section class="text-insights-table tabular-nums">
            <h3 class="flex justify-between gap-3 text-workspace-chrome">
              Saved by the cache
              <span class="font-medium">{formatSpend(report.cache.savedUsd)}</span>
            </h3>
            {#if report.cache.readShare !== null}
              <div class="mt-2 h-1 overflow-hidden rounded-full bg-[var(--wash-2)]" aria-hidden="true">
                <span class="block h-full rounded-full bg-(--muted-foreground)" style="width:{report.cache.readShare * 100}%"></span>
              </div>
              <p class="pt-1.5 text-insights-chrome text-muted-foreground">{formatPercent(report.cache.readShare)} of the input came from it</p>
            {/if}
          </section>
        {/if}
      </div>
      <div class="flex min-w-0 flex-col gap-9">
        <SpendChart buckets={report.buckets} providers={report.providers} heading={STEP_HEADING[report.step]} />
        <SpendBreakdown
          rows={report.rows[store.grouping]}
          grouping={store.grouping}
          onGroupingChange={(grouping) => (store.grouping = grouping)}
          hasBefore={report.before !== null}
        />
        {#if report.costliest.length > 0}
          <section>
            <h3 class="flex items-baseline justify-between gap-3 pb-2 text-workspace-chrome font-medium">
              Most expensive turns
              <button
                type="button"
                class="shrink-0 cursor-pointer rounded-md text-insights-table font-normal text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:tap-area"
                onclick={onShowCostliest}>Show all</button
              >
            </h3>
            <ul>
              {#each report.costliest as turn (turn.traceId)}
                <li class="border-t border-(--hairline)">
                  <button
                    type="button"
                    class="grid h-10 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_5rem] items-center gap-x-3 overflow-hidden text-left text-insights-table tabular-nums outline-none hover:bg-[var(--wash-1)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-11"
                    onclick={() => onOpenTurn(turn.traceId)}
                  >
                    <span class="truncate" title={turn.title}>{turn.title}</span>
                    <span class="text-muted-foreground">{formatDay(turn.startedAt)}</span>
                    <span class="text-right font-medium">{formatSpend(turn.costUsd)}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </section>
        {/if}
      </div>
    </div>
  {/if}
</div>
