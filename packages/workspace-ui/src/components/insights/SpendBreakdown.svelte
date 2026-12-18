<script lang="ts">
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { formatSpend, formatSpendChange, onlyProvider, SPEND_PROVIDERS, type SpendGrouping, type SpendRow } from "./lib/spend";
  import SegmentedChoice from "./SegmentedChoice.svelte";

  interface Props {
    rows: SpendRow[];
    grouping: SpendGrouping;
    onGroupingChange: (grouping: SpendGrouping) => void;
    hasBefore: boolean;
  }

  let { rows, grouping, onGroupingChange, hasBefore }: Props = $props();

  const GROUPINGS: Array<{ id: SpendGrouping; label: string }> = [
    { id: "model", label: "Model" },
    { id: "project", label: "Project" },
    { id: "origin", label: "Started by" },
  ];
  const FIRST_ROWS = 8;

  let showsAll = $state(false);
  const visible = $derived(showsAll ? rows : rows.slice(0, FIRST_ROWS));
  const largest = $derived(Math.max(1e-9, ...rows.map((row) => row.costUsd)));
</script>

<section class="min-w-0">
  <div class="flex flex-wrap items-center justify-between gap-3 pb-2">
    <h3 class="text-workspace-chrome font-medium">Where it went</h3>
    <SegmentedChoice choices={GROUPINGS} value={grouping} onChange={onGroupingChange} label="Group the cost" />
  </div>
  <table class="w-full table-fixed text-insights-table tabular-nums">
    <thead class="text-insights-chrome text-muted-foreground">
      <tr class="h-7">
        <th class="text-left font-normal" scope="col">{GROUPINGS.find((entry) => entry.id === grouping)?.label}</th>
        <th class="w-18 text-right font-normal" scope="col">Cost</th>
        <th class="w-16 text-right font-normal" scope="col">Turns</th>
        <th class="w-20 text-right font-normal @max-[34rem]:hidden" scope="col">Per turn</th>
        {#if hasBefore}<th class="w-26 text-right font-normal @max-[34rem]:hidden" scope="col">Against before</th>{/if}
      </tr>
    </thead>
    <tbody>
      {#each visible as row (row.key)}
        {@const provider = grouping === "model" ? onlyProvider(row) : null}
        <tr class="h-11 border-t border-(--hairline)">
          <td class="pr-6">
            <div class="flex items-center gap-2.5">
              {#if grouping === "model"}
                <span class="flex size-4.5 shrink-0 items-center justify-center">{#if provider}<ProviderMark mark={provider} size={14} transparent />{/if}</span>
              {/if}
              <div class="min-w-0 flex-1">
                <span class="block truncate" title={row.label}>{row.label}</span>
                <span class="mt-1 flex h-[3px] max-w-64 gap-0.5" aria-hidden="true">
                  {#each SPEND_PROVIDERS as entry (entry.id)}
                    {#if row.costs[entry.id] > 0}
                      <span class="h-full min-w-[3px] rounded-full" style="width:{(row.costs[entry.id] / largest) * 100}%;background:{entry.color}"></span>
                    {/if}
                  {/each}
                </span>
              </div>
            </div>
          </td>
          <td class="text-right font-medium">{formatSpend(row.costUsd)}</td>
          <td class="text-right text-muted-foreground">{row.turns.toLocaleString()}</td>
          <td class="text-right text-muted-foreground @max-[34rem]:hidden">{formatSpend(row.costUsd / Math.max(1, row.turns))}</td>
          {#if hasBefore}<td class="text-right text-muted-foreground @max-[34rem]:hidden">{formatSpendChange(row.costUsd, row.beforeUsd)}</td>{/if}
        </tr>
      {/each}
    </tbody>
  </table>
  {#if rows.length > FIRST_ROWS}
    <button
      type="button"
      class="-mx-2 mt-1 flex h-7 cursor-pointer items-center rounded-lg px-2 text-insights-table text-muted-foreground outline-none hover:bg-[var(--wash-1)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10"
      aria-expanded={showsAll}
      onclick={() => (showsAll = !showsAll)}
    >
      {showsAll ? "Show fewer" : `Show all ${rows.length}`}
    </button>
  {/if}
</section>
