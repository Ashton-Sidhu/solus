<script lang="ts">
  import { Skeleton } from "../ui/skeleton";

  const POINTS = Array.from({ length: 64 }, (_, index) => ({
    left: ((index * 37 + 11) % 100) * 0.99,
    top: 12 + ((index * 53 + 7) % 78),
  }));
  const PROMPT_WIDTHS = [38, 52, 30, 44, 58, 34, 47, 40];
</script>

<section class="flex shrink-0 flex-col gap-4 px-2.5 pb-4 @max-[34rem]:px-0" aria-hidden="true">
  <header class="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2">
    <Skeleton class="h-4 w-24 rounded opacity-65" />
    <span class="flex-1"></span>
    <Skeleton class="h-7 w-44 rounded-lg opacity-40" />
  </header>
  <div class="flex h-52 flex-col pb-5 pl-10 [@media(min-height:1000px)]:h-60">
    <div class="relative flex-1 shadow-[inset_0_-1px_0_var(--hairline-strong)]">
      {#each POINTS as point, index (index)}
        <span class="absolute size-1.5 rounded-full bg-muted-foreground/25" style="left:{point.left}%;top:{point.top}%"></span>
      {/each}
    </div>
  </div>
</section>

<section class="min-h-35 flex-1 overflow-hidden pt-14" aria-hidden="true">
  {#each PROMPT_WIDTHS as width, row (row)}
    {@const delay = `animation-delay:${row * 70}ms`}
    <div class="flex h-9 items-center gap-3 px-3">
      <Skeleton class="h-2.5 w-14 shrink-0 rounded opacity-50" style={delay} />
      <div class="min-w-0 flex-1"><Skeleton class="h-2.5 rounded opacity-60" style="width:{width}%;{delay}" /></div>
      <Skeleton class="h-2.5 w-24 shrink-0 rounded opacity-40 @max-[44rem]:hidden" style={delay} />
      <Skeleton class="h-2.5 w-16 shrink-0 rounded opacity-40" style={delay} />
      <Skeleton class="h-2.5 w-12 shrink-0 rounded opacity-35" style={delay} />
    </div>
  {/each}
</section>
