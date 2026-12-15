<script lang="ts">
  import { Activity as TurnsIcon, CircleDollarSign as CostIcon, Wrench as ToolsIcon } from "@lucide/svelte";
  import type { InsightsView } from "../../contexts";
  import PageTabs from "../ui/tabs/PageTabs.svelte";
  import type { TimeRange } from "./lib/time-range";
  import TimeRangePicker from "./TimeRangePicker.svelte";

  interface Props {
    view: InsightsView | "turns";
    onChange: (view: InsightsView | "turns") => void;
    range: TimeRange;
    onRangeChange: (range: TimeRange) => void;
  }

  let { view, onChange, range, onRangeChange }: Props = $props();

  const VIEWS = [
    { id: "turns", label: "Turns", icon: TurnsIcon },
    { id: "tools", label: "Tools", icon: ToolsIcon },
    { id: "cost", label: "Cost", icon: CostIcon },
  ] as const;
</script>

<PageTabs label="Insights" tabs={VIEWS} value={view} onSelect={onChange}>
  {#snippet children(entry)}
    <entry.icon class="@max-[28rem]:hidden" strokeWidth={1.75} aria-hidden="true" />
    {entry.label}
  {/snippet}
  {#snippet actions()}
    <div class="max-w-[45%]">
      <TimeRangePicker {range} {onRangeChange} />
    </div>
  {/snippet}
</PageTabs>
