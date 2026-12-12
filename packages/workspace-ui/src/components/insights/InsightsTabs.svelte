<script lang="ts">
  import { Activity as TurnsIcon, CircleDollarSign as CostIcon, Wrench as ToolsIcon } from "@lucide/svelte";
  import type { InsightsView } from "../../contexts";
  import * as Tabs from "../ui/tabs";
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

<div class="flex items-center justify-between gap-4 border-b border-(--hairline-strong)">
  <Tabs.Root class="min-w-0" value={view} onValueChange={(value) => onChange(VIEWS.find((entry) => entry.id === value)?.id ?? "turns")}>
    <Tabs.List variant="line" class="h-10! gap-7 p-0 pl-2.5 @max-[34rem]:gap-5 @max-[34rem]:pl-1 pointer-coarse:h-11!" aria-label="Insights">
      {#each VIEWS as entry (entry.id)}
        <Tabs.Trigger
          value={entry.id}
          class="h-full flex-none cursor-pointer gap-2 rounded-sm border-0 px-0 text-[length:calc(var(--text-workspace-chrome)+1px)] text-muted-foreground hover:text-foreground after:bottom-[-1px]! data-active:text-foreground [&_svg]:opacity-70 data-active:[&_svg]:opacity-100"
        ><entry.icon strokeWidth={1.75} aria-hidden="true" />{entry.label}</Tabs.Trigger>
      {/each}
    </Tabs.List>
  </Tabs.Root>
  <TimeRangePicker {range} {onRangeChange} />
</div>
