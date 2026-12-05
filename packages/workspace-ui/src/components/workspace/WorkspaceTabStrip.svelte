<script lang="ts">
  import type { WorkspaceTab, WorkspaceTabSpec } from "./lib/workspace-items";
  import type { PresencePerson } from "../presence/lib/presence-people";
  import PresenceStack from "../presence/PresenceStack.svelte";

  interface Props {
    tabs: WorkspaceTabSpec[];
    tab: WorkspaceTab;
    onSelect: (tab: WorkspaceTab) => void;
    presentIn: (tab: WorkspaceTab) => PresencePerson[];
  }
  let { tabs, tab, onSelect, presentIn }: Props = $props();
</script>

<div
  class="no-drag flex h-11 shrink-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:h-0"
  role="tablist"
  aria-label="Workspace groups"
>
  {#each tabs as spec (spec.id)}
    {@const isActive = spec.id === tab}
    {@const present = presentIn(spec.id)}
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      data-testid="workspace-tab"
      data-tab={spec.id}
      class="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border-0 px-3 text-workspace-chrome transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] pointer-coarse:tap-area {isActive
        ? 'bg-[var(--wash-3)] font-medium text-foreground shadow-[inset_0_0_0_.5px_var(--hairline-strong)]'
        : 'bg-transparent font-normal text-muted-foreground hover:bg-[var(--wash-2)] hover:text-foreground'}"
      onclick={() => onSelect(spec.id)}
    >
      {spec.label}
      {#if spec.count}
        <span class="text-xs tabular-nums text-muted-foreground">{spec.count}</span>
      {/if}
      {#if present.length > 0}
        <PresenceStack people={present} size={14} max={2} class="ml-0.5" />
      {/if}
    </button>
  {/each}
</div>
