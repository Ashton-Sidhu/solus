<script lang="ts" generics="Run extends { id: string; text: string; at: number; rowCount?: number }">
  import { History as HistoryIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { formatAge, formatRowCount, singleLine } from "./lib/format";

  let { history, onOpen, empty = "Queries you run show here until you close Insights." }: {
    history: Run[];
    onOpen: (run: Run) => void;
    empty?: string;
  } = $props();

  let now = $state(Date.now());
</script>

<DropdownMenu.Root onOpenChange={(open) => open && (now = Date.now())}>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <Button {...props} variant="ghost" size="icon-sm" class="rounded-lg text-muted-foreground aria-expanded:bg-[var(--wash-2)] pointer-coarse:tap-area" title="Queries you ran" aria-label="Queries you ran">
        <HistoryIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
      </Button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content side="bottom" align="end" sideOffset={8} class="max-h-[min(26rem,60vh)] w-96 max-w-[calc(100vw-2rem)] [&_.menu-row]:text-workspace-chrome">
    {#if history.length === 0}
      <p class="px-2.5 py-2 text-insights-table text-muted-foreground">{empty}</p>
    {/if}
    {#each history as run (run.id)}
      <DropdownMenu.Item title={run.text} onSelect={() => onOpen(run)}>
        <span class="min-w-0 flex-1 truncate">{singleLine(run.text)}</span>
        <span class="shrink-0 text-insights-chrome tabular-nums text-muted-foreground">{#if run.rowCount !== undefined}{formatRowCount(run.rowCount)}, {/if}{formatAge(run.at, now)} ago</span>
      </DropdownMenu.Item>
    {/each}
  </DropdownMenu.Content>
</DropdownMenu.Root>
