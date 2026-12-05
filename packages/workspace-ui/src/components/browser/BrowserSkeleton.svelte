<script lang="ts">
  import { Skeleton } from "../ui/skeleton";


  interface Props {
    label: string;
  }

  let { label }: Props = $props();

  const ROWS = [72, 46, 61, 38, 55, 66, 42, 58, 34, 50];
</script>

<div
  class="absolute inset-0 flex flex-col gap-3 overflow-hidden bg-(--solus-container-bg) px-5 py-4"
  role="status"
  aria-label="Loading {label}"
>
  <div class="flex items-center gap-2" aria-hidden="true">
    <Skeleton class="h-[0.625rem] w-20 shrink-0 rounded-[0.1875rem]" />
    <span class="flex-1"></span>
    <Skeleton class="h-[0.625rem] w-10 shrink-0 rounded-[0.1875rem]" />
    <Skeleton class="h-[0.625rem] w-10 shrink-0 rounded-[0.1875rem]" />
  </div>

  <div class="flex flex-col gap-2.5" aria-hidden="true">
    {#each ROWS as width, i (i)}
      <Skeleton
        class="h-[0.625rem] shrink-0 rounded-[0.1875rem]"
        style="width:{width}%;animation-delay:{i * 45}ms"
      />
    {/each}
  </div>
</div>
