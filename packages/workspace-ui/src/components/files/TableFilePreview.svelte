<script lang="ts">
  import { parseDelimitedRows, tableDelimiter } from "./lib/delimited-table";
  import SpreadsheetGrid from "./SpreadsheetGrid.svelte";

  let { contents, title, positionKey }: { contents: string; title: string; positionKey: string } = $props();
  const rows = $derived(parseDelimitedRows(contents, tableDelimiter(title, contents)));
</script>

<div class="@container flex min-h-0 flex-1 flex-col pt-3">
  {#key positionKey}
    <SpreadsheetGrid {rows} {title} {positionKey} />
  {/key}
</div>
