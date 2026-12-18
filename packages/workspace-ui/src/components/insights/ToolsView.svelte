<script lang="ts">
  import { untrack } from "svelte";
  import { formatRoundDuration } from "./lib/format";
  import { largestShare, type UsageGrouping } from "./lib/tool-usage";
  import type { TimeRange } from "./lib/time-range";
  import LeadFigure from "./LeadFigure.svelte";
  import PageHeadline from "./PageHeadline.svelte";
  import ReadFailure from "./ReadFailure.svelte";
  import SegmentedChoice from "./SegmentedChoice.svelte";
  import SlowestCalls from "./SlowestCalls.svelte";
  import { toolsInsightsStore as store } from "./tools-insights.store.svelte";
  import UsageDetailPanel from "./UsageDetailPanel.svelte";
  import UsageSkeleton from "./UsageSkeleton.svelte";
  import UsageTable from "./UsageTable.svelte";

  interface Props {
    serverId: string | null;
    range: TimeRange;
    onOpenTurn: (traceId: string, spanId?: string | null) => void;
  }

  let { serverId, range, onOpenTurn }: Props = $props();

  const GROUPINGS: Array<{ id: UsageGrouping; label: string }> = [
    { id: "tool", label: "By tool" },
    { id: "model", label: "By model" },
    { id: "project", label: "By project" },
  ];

  $effect(() => {
    const host = serverId;
    const period = range;
    untrack(() => store.open(host, period));
  });
  $effect(() => store.watchTurns());

  const totalMs = $derived((store.rows ?? []).reduce((sum, row) => sum + row.totalMs, 0));
  const calls = $derived((store.rows ?? []).reduce((sum, row) => sum + row.calls, 0));
  const share = $derived(store.grouping === "tool" && store.rows ? largestShare(store.rows) : null);
</script>

{#if store.error}
  <ReadFailure message={store.error} onRetry={() => void store.refresh()} />
{/if}

<div class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2.5 pt-2 pb-8" aria-busy={store.loading}>
  {#if !store.rows}
    {#if store.loading}<UsageSkeleton />{/if}
  {:else if store.rows.length === 0}
    <PageHeadline title="No tools ran in this period." detail="Make the period longer to see more." />
  {:else}
    <div class="flex flex-wrap items-end gap-x-6 gap-y-3 pb-5">
      <div class="min-w-0 flex-1 basis-80">
        <LeadFigure figure={formatRoundDuration(totalMs)} label="Time that tools ran">
          <p>in {calls.toLocaleString()} {calls === 1 ? "tool call" : "tool calls"}</p>
          {#if share}<p>{share}</p>{/if}
        </LeadFigure>
      </div>
      <SegmentedChoice choices={GROUPINGS} value={store.grouping} onChange={(grouping) => store.setGrouping(grouping)} label="Group the calls" />
    </div>
    <div class="grid grid-cols-1 gap-y-8 @min-[62rem]:grid-cols-[minmax(0,1fr)_20rem]">
      <div class="flex min-w-0 flex-col gap-8 @min-[62rem]:pr-6">
        <UsageTable rows={store.rows} grouping={store.grouping} selectedKey={store.selectedKey} onSelect={(key) => store.select(key)} />
        {#if store.slowest.length > 0}
          <SlowestCalls calls={store.slowest} {onOpenTurn} />
        {/if}
      </div>
      {#if store.selected}
        <div class="min-w-0 @min-[62rem]:border-l @min-[62rem]:border-(--hairline) @min-[62rem]:pl-6">
          <UsageDetailPanel
            row={store.selected}
            grouping={store.grouping}
            detail={store.detail?.key === store.selectedKey ? store.detail : null}
            error={store.detailError}
            {onOpenTurn}
          />
        </div>
      {/if}
    </div>
  {/if}
</div>
