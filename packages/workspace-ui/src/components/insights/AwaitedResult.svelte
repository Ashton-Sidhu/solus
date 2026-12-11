<script lang="ts">
  import { awaitedColumns } from "./lib/result-shape";
  import { columnGrows, columnTrack } from "./lib/table-grid";

  interface Props {
    columnNames: string[];
  }

  let { columnNames }: Props = $props();

  const ROWS = [0, 1, 2, 3, 4, 5, 6, 7];
  const columns = $derived(awaitedColumns(columnNames));

  function barWidth(row: number, column: number): string {
    return `${44 + ((row * 23 + column * 17) % 41)}%`;
  }
</script>

<section class="flex min-h-35 flex-1 flex-col overflow-hidden" aria-hidden="true">
  <header class="flex min-h-13 shrink-0 items-center px-3 py-2 shadow-[inset_0_-0.5px_0_var(--hairline-strong)]">
    {#if columns.length > 0}
      <h2 class="m-0 text-insights-chrome font-medium text-foreground">Result</h2>
    {/if}
  </header>
  <div class="min-h-0 flex-1 overflow-hidden [mask-image:linear-gradient(to_bottom,black_30%,transparent)]">
    <div class="flex h-9 min-w-full items-center shadow-[inset_0_-1px_0_var(--hairline-strong)]">
      {#each columns as column (column.name)}
        <span
          class="truncate px-3 text-insights-table text-muted-foreground {column.numeric ? 'text-right' : ''}"
          style="flex:{columnGrows(column, columns) ? 1 : 0} 0 {columnTrack(column)}px">{column.name}</span
        >
      {/each}
    </div>
    {#each ROWS as row (row)}
      <div class="flex h-10 min-w-full items-center shadow-[inset_0_-0.5px_0_var(--hairline)]">
        {#each columns as column, index (column.name)}
          <span
            class="flex px-3 {column.numeric ? 'justify-end' : ''}"
            style="flex:{columnGrows(column, columns) ? 1 : 0} 0 {columnTrack(column)}px"
          >
            <span class="h-2 rounded-full bg-[var(--wash-3)]" style="width:{barWidth(row, index)}"></span>
          </span>
        {/each}
      </div>
    {/each}
  </div>
</section>
