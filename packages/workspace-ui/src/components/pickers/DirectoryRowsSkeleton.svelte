<script lang="ts">
  import { Skeleton } from "../ui/skeleton";

  let { label = "Loading folders" }: { label?: string } = $props();

  const NAME_WIDTHS = ["42%", "58%", "34%", "66%", "48%", "38%", "54%", "44%"];
</script>

<div class="rows flex w-full flex-col pt-9" role="status" aria-busy="true" aria-label={label}>
  {#each NAME_WIDTHS as width, index (index)}
    <div
      class="flex h-10 w-full shrink-0 items-center gap-3 px-5"
      style:opacity={1 - index * 0.11}
      aria-hidden="true"
    >
      <Skeleton class="size-4.5 shrink-0 rounded-[0.3rem]" />
      <Skeleton class="h-2.5" style="width: {width}" />
      {#if index % 3 === 0}
        <Skeleton class="ml-auto h-2.5 w-20 @max-[24rem]/picker:hidden" />
      {/if}
    </div>
  {/each}
</div>

<style>
  .rows {
    animation: rows-in 0.2s var(--ease-premium, ease-out) 0.3s both;
  }
  @keyframes rows-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .rows {
      animation: none;
    }
  }
</style>
