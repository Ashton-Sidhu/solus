<script lang="ts" generics="TData extends RowData">
  import type { RowData, SvelteTable } from '@tanstack/svelte-table'
  import { ChevronDown as CaretDownIcon, SlidersHorizontal as SlidersHorizontalIcon } from "@lucide/svelte";
  import InsightsPill from '../InsightsPill.svelte'
  import * as DropdownMenu from '../../ui/dropdown-menu'
  import type { InsightsTableFeatures } from './data-table-features'

  // Which columns a table shows. It is its own control rather than part of the
  // toolbar because it belongs at the trailing edge of the header band, and a
  // grain's own controls — a status filter, a grouping toggle — sit between it
  // and the search field.

  let { table }: { table: SvelteTable<InsightsTableFeatures, TData> } = $props()
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <InsightsPill {...props}>
        <SlidersHorizontalIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
        <span class="hidden sm:inline">Columns</span>
        <CaretDownIcon class="size-3.5 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
      </InsightsPill>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" class="min-w-44">
    <DropdownMenu.Label class="text-insights-chrome uppercase text-muted-foreground">
      Visible columns
    </DropdownMenu.Label>
    <DropdownMenu.Separator />
    {#each table.getAllColumns().filter((column) => column.getCanHide()) as column (column.id)}
      <DropdownMenu.CheckboxItem
        bind:checked={() => column.getIsVisible(), (value) => column.toggleVisibility(Boolean(value))}
      >
        {typeof column.columnDef.header === 'string' ? column.columnDef.header : column.id}
      </DropdownMenu.CheckboxItem>
    {/each}
  </DropdownMenu.Content>
</DropdownMenu.Root>
