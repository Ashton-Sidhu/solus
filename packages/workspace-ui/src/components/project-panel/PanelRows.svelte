<script lang="ts">
  import type { Snippet } from "svelte";
  import { getSettingsContext } from "../../contexts";
  import { isPanelRowVisible, type PanelSectionId, type ProjectPanelItemId } from "./lib/panel-items";
  import { panelRows } from "./lib/panel-order";

  interface Props {
    section: PanelSectionId;
    enabled?: boolean;
    hiddenItems: readonly string[];
    children: Snippet<[ProjectPanelItemId]>;
  }
  let { section, hiddenItems, children, enabled = true }: Props = $props();
  const settings = getSettingsContext();
  const rows = $derived(panelRows(section, enabled ? settings.projectPanelOrder : []).filter(({ id }) => isPanelRowVisible(hiddenItems, id)));
</script>

{#each rows as row (row.id)}
  {#if enabled}
    <div data-panel-item={row.id} draggable="true" data-panel-drag class="min-w-0 cursor-grab empty:hidden" class:py-1={row.id === "goal.budget"}>
      {@render children(row.id)}
    </div>
  {:else}
    {@render children(row.id)}
  {/if}
{/each}
