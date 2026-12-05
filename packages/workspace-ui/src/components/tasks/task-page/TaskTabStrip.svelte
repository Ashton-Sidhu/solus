<script lang="ts">
  import { taskTabs, type TaskTabCounts, type TaskTabId } from "./lib/task-tabs";

  interface Props {
    tab: TaskTabId;
    counts: TaskTabCounts;
    readOnly?: boolean;
    onSelect: (tab: TaskTabId) => void;
  }
  let { tab, counts, readOnly = false, onSelect }: Props = $props();

  const tabs = $derived(taskTabs(counts).filter(({ id }) => !readOnly || id === "overview" || id === "activity"));
</script>

<div
  class="no-drag flex h-11 shrink-0 items-stretch gap-4 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:h-0"
  role="tablist"
  aria-label="Issue sections"
>
  {#each tabs as spec (spec.id)}
    {@const isActive = spec.id === tab}
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      class="flex shrink-0 cursor-pointer items-center gap-1.5 border-0 bg-transparent px-0 text-workspace-chrome transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] {isActive
        ? 'font-semibold tracking-[-0.008em] text-foreground shadow-[inset_0_-2px_0_var(--primary)]'
        : 'font-normal text-muted-foreground hover:text-foreground'}"
      onclick={() => onSelect(spec.id)}
    >
      {spec.label}
      {#if spec.count}
        <span class="font-mono text-xs tabular-nums opacity-70"
          >{spec.count}</span
        >
      {/if}
    </button>
  {/each}
</div>
