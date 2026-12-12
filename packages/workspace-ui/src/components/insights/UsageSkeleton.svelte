<script lang="ts">
  import { Skeleton } from "../ui/skeleton";

  const ROWS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
</script>

<div class="flex flex-col gap-6" aria-hidden="true">
  <div>
    <Skeleton class="h-10.5 w-48 rounded-md opacity-65" />
    <Skeleton class="mt-4 h-3 w-32 rounded opacity-45" />
    <Skeleton class="mt-2.5 h-3 w-56 rounded opacity-40" />
  </div>
  <div class="flex flex-col gap-5">
    {#each ROWS as row (row)}
      <div class="flex items-center gap-4">
        <Skeleton class="h-3 min-w-0 flex-1 rounded opacity-60" style="animation-delay:{row * 70}ms" />
        <Skeleton class="h-3 w-16 rounded opacity-45" style="animation-delay:{row * 70}ms" />
        <Skeleton class="h-3 w-16 rounded opacity-40" style="animation-delay:{row * 70}ms" />
      </div>
    {/each}
  </div>
</div>
