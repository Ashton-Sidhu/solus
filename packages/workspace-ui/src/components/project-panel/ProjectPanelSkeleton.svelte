<script lang="ts">
  import { Skeleton } from "../ui/skeleton";
</script>

<div
  class="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-2"
  role="status"
  aria-label="Loading project panel"
>
  <div
    class="flex shrink-0 flex-col rounded-2xl border border-[color-mix(in_srgb,var(--solus-text-primary)_8%,transparent)] p-1.5 shadow-[0_1px_2px_-1px_rgba(0,0,0,0.05)] dark:border-[color-mix(in_srgb,var(--solus-text-primary)_11%,transparent)] dark:shadow-none"
    aria-hidden="true"
  >
    <div class="flex min-h-6 items-center px-1.5">
      <Skeleton class="h-3 w-20 rounded opacity-45" />
    </div>
    <div class="flex flex-col gap-px pt-1.5 pb-2">
      {#each [72, 64, 48] as width, index (index)}
        <div class="flex min-h-8 items-center gap-2 px-2 py-[0.3125rem]">
          <Skeleton class="size-4 shrink-0 rounded opacity-45" />
          <Skeleton class="h-3 rounded opacity-45" style="width: {width}%" />
        </div>
      {/each}
    </div>
  </div>

  <div
    class="flex shrink-0 flex-col rounded-2xl border border-[color-mix(in_srgb,var(--solus-text-primary)_8%,transparent)] p-1.5 shadow-[0_1px_2px_-1px_rgba(0,0,0,0.05)] dark:border-[color-mix(in_srgb,var(--solus-text-primary)_11%,transparent)] dark:shadow-none"
    aria-hidden="true"
  >
    <div class="flex min-h-6 items-center px-1.5">
      <Skeleton class="h-3 w-10 rounded opacity-45" />
    </div>
    <div class="flex flex-col gap-px pt-1.5">
      {#each [44, 58, 52, 66] as width, index (index)}
        <div class="flex min-h-8 items-center gap-2 px-2 py-[0.3125rem]">
          <Skeleton class="size-4 shrink-0 rounded opacity-45" />
          <Skeleton class="h-3 rounded opacity-45" style="width: {width}%" />
        </div>
      {/each}
    </div>
  </div>
</div>
