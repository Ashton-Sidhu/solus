<script lang="ts">
  import UnifiedAutocompleteMenu from "../input/UnifiedAutocompleteMenu.svelte";
  import type { MentionPicker } from "./lib/mention-picker.svelte";

  let { picker }: { picker: MentionPicker } = $props();
  const placement = $derived(
    picker.anchorRect && picker.anchorRect.top > window.innerHeight / 2 ? "up" : "down",
  );
</script>

{#if picker.open}
  <UnifiedAutocompleteMenu
    rows={picker.rows}
    triggerChar="@"
    selectedIndex={picker.selectedIndex}
    anchorRect={picker.anchorRect}
    onActivate={picker.activate}
    onHover={(index) => picker.hoverRow(index)}
    onBack={picker.dismiss}
    enterVerb="insert"
    tabVerb="insert"
    showTabHint={false}
    footer=""
    sessionPreview=""
    {placement}
    onDismiss={picker.dismiss}
  />
{/if}
