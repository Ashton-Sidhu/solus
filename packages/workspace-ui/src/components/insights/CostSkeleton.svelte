<script lang="ts">
  import { Skeleton } from "../ui/skeleton";

  const PROVIDERS = [0, 1, 2];
  const ROWS = [0, 1, 2, 3, 4, 5];
</script>

<div class="grid grid-cols-1 gap-x-14 gap-y-8 @min-[58rem]:grid-cols-[15.5rem_minmax(0,1fr)]" aria-hidden="true">
  <div class="flex flex-col gap-8">
    <div>
      <Skeleton class="h-10.5 w-36 rounded-md opacity-65" />
      <Skeleton class="mt-4 h-3 w-40 rounded opacity-45" />
      <Skeleton class="mt-2.5 h-3 w-48 rounded opacity-40" />
    </div>
    <div class="flex flex-col gap-4.5">
      {#each PROVIDERS as provider (provider)}
        <div style="--delay:{provider * 70}ms">
          <div class="flex h-5 items-center justify-between">
            <Skeleton class="h-3 w-24 rounded opacity-55 [animation-delay:var(--delay)]" />
            <Skeleton class="h-3 w-12 rounded opacity-55 [animation-delay:var(--delay)]" />
          </div>
          <Skeleton class="mt-2 h-1 rounded-full opacity-45 [animation-delay:var(--delay)]" />
          <div class="h-5.5"></div>
        </div>
      {/each}
    </div>
  </div>
  <div class="flex min-w-0 flex-col gap-9">
    <div>
      <Skeleton class="mb-4 h-4 w-20 rounded opacity-55" />
      <Skeleton class="h-64 rounded-md opacity-30" />
      <div class="h-6"></div>
    </div>
    <div class="flex flex-col">
      <div class="h-16 pt-1.5"><Skeleton class="h-4 w-28 rounded opacity-55" /></div>
      {#each ROWS as row (row)}
        <div class="flex h-11 items-center gap-4 border-t border-(--hairline)" style="--delay:{row * 70}ms">
          <Skeleton class="h-3 w-40 rounded opacity-55 [animation-delay:var(--delay)]" />
          <span class="flex-1"></span>
          <Skeleton class="h-3 w-14 rounded opacity-50 [animation-delay:var(--delay)]" />
          <Skeleton class="h-3 w-12 rounded opacity-40 [animation-delay:var(--delay)]" />
        </div>
      {/each}
    </div>
  </div>
</div>
