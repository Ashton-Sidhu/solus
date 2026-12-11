<script lang="ts">
  import { Skeleton } from "../../ui/skeleton";

  const ROWS = [
    { left: 0, width: 8 },
    { left: 8, width: 14 },
    { left: 22, width: 6 },
    { left: 28, width: 18 },
    { left: 46, width: 5 },
    { left: 51, width: 21 },
    { left: 72, width: 9 },
    { left: 81, width: 16 },
  ];
</script>

<div class="flex flex-col pt-4" role="status" aria-busy="true" aria-label="Reading the turn">
  <Skeleton class="h-6 w-96 max-w-full rounded-md opacity-60" />
  <Skeleton class="mt-3.5 h-4 w-120 max-w-full rounded-md opacity-40" />
  <Skeleton class="mt-6 h-8 w-70 rounded-full opacity-40" />
  <div class="flex flex-col gap-3.5 pt-8">
    {#each ROWS as row, index (index)}
      <div class="flex items-center gap-8">
        <Skeleton class="h-3 w-28 shrink-0 rounded-sm opacity-40" />
        <div class="min-w-0 flex-1"><Skeleton class="h-3 rounded-sm opacity-50" style="margin-left:{row.left}%;width:{row.width}%" /></div>
      </div>
    {/each}
  </div>
</div>
