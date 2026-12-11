<script lang="ts" module>
  export type TurnTab = "steps" | "conversation" | "changes";
</script>

<script lang="ts">
  import * as Tabs from "../../ui/tabs";

  interface Props {
    tab: TurnTab;
    onChange: (tab: TurnTab) => void;
    changedFiles: number | null;
  }

  let { tab, onChange, changedFiles }: Props = $props();

  const TABS: Array<{ id: TurnTab; label: string }> = [
    { id: "steps", label: "Steps" },
    { id: "conversation", label: "Conversation" },
    { id: "changes", label: "Changes" },
  ];
</script>

<Tabs.Root value={tab} onValueChange={(value) => onChange(TABS.find((entry) => entry.id === value)?.id ?? "steps")}>
  <Tabs.List class="h-8! rounded-full bg-[var(--wash-2)] p-0.5 pointer-coarse:h-10!">
    {#each TABS as entry (entry.id)}
      <Tabs.Trigger
        value={entry.id}
        class="h-full cursor-pointer rounded-full border-0 px-3 text-workspace-chrome font-normal text-foreground! data-active:bg-(--solus-tx-card-bg)! data-active:shadow-[shadow:0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_11%,transparent),0_1px_3px_color-mix(in_oklch,var(--foreground)_8%,transparent)]!"
      >
        {entry.label}
        {#if entry.id === "changes" && changedFiles}
          <span class="text-insights-chrome tabular-nums text-muted-foreground">{changedFiles}</span>
        {/if}
      </Tabs.Trigger>
    {/each}
  </Tabs.List>
</Tabs.Root>
