<script lang="ts">
  import type { MetricsTurnStatusCounts } from "@solus/contracts/observability-types";
  import InsightsPill from "./InsightsPill.svelte";
  import type { TurnStatusFilter } from "./lib/turn-rows";
  import { FAILED_MARK, STOPPED_MARK } from "./lib/turn-status";
  import TurnStatusMark from "./TurnStatusMark.svelte";

  interface Props {
    counts: MetricsTurnStatusCounts;
    value: TurnStatusFilter | null;
    onChange: (status: TurnStatusFilter | null) => void;
  }

  let { counts, value, onChange }: Props = $props();

  const CHOICES = [
    { status: "interrupted", mark: STOPPED_MARK },
    { status: "error", mark: FAILED_MARK },
  ] as const;
  const shown = $derived(CHOICES.filter(({ status }) => counts[status] > 0 || value === status));
</script>

{#each shown as { status, mark } (status)}
  {@const isActive = value === status}
  <InsightsPill
    pressed={isActive}
    aria-pressed={isActive}
    aria-label="{mark.label}, {counts[status]}"
    title={isActive ? "Show every turn" : `Show only the ${mark.label.toLowerCase()} turns`}
    onclick={() => onChange(isActive ? null : status)}
  >
    <TurnStatusMark {mark} />
    <span class="@max-[44rem]:hidden">{mark.label}</span>
    <span class="tabular-nums text-muted-foreground">{counts[status].toLocaleString()}</span>
  </InsightsPill>
{/each}
