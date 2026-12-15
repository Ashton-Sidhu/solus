<script lang="ts">
  import type { WorkspaceTab, WorkspaceTabSpec } from "./lib/workspace-items";
  import type { PresencePerson } from "../presence/lib/presence-people";
  import PresenceStack from "../presence/PresenceStack.svelte";
  import PageTabs from "../ui/tabs/PageTabs.svelte";

  interface Props {
    tabs: WorkspaceTabSpec[];
    tab: WorkspaceTab;
    onSelect: (tab: WorkspaceTab) => void;
    presentIn: (tab: WorkspaceTab) => PresencePerson[];
  }
  let { tabs, tab, onSelect, presentIn }: Props = $props();
</script>

<PageTabs label="Workspace groups" {tabs} value={tab} {onSelect} testId="workspace-tab">
  {#snippet children(spec)}
    {@const present = presentIn(spec.id)}
    {spec.label}
    {#if spec.count}
      <span class="text-xs tabular-nums text-muted-foreground">{spec.count}</span>
    {/if}
    {#if present.length > 0}
      <PresenceStack people={present} size={14} max={2} class="ml-0.5" />
    {/if}
  {/snippet}
</PageTabs>
