<script lang="ts">
  import { Skeleton } from "../skeleton";

  interface Props {
    identWidth?: number;
    plan?: number[][];
  }
  let {
    identWidth = 62,
    plan = [[58, 40, 49, 34, 45, 38]],
  }: Props = $props();
</script>

<div aria-busy="true" aria-label="Loading">
  {#each plan as rows, groupIndex (groupIndex)}
    <div class="pt-1.5">
      <div class="flex h-[30px] w-full items-center gap-2.5 px-1.5">
        <span class="size-[11px] shrink-0"></span>
        <Skeleton class="h-2 w-14 rounded-[0.1875rem]" />
        <span class="h-px flex-1 bg-[var(--hairline)]"></span>
      </div>

      {#each rows as width, rowIndex (rowIndex)}
        <div
          class="flex h-11 w-full items-center gap-[11px] pr-3 pl-2.5 [animation-delay:var(--stagger)]"
          style="--stagger: {(groupIndex * 4 + rowIndex) * 90}ms"
        >
          <Skeleton class="size-5 shrink-0 rounded-full" />
          <Skeleton class="h-2.5 shrink-0 rounded-[0.1875rem] w-(--ident-w)" style="--ident-w: {identWidth}px" />
          <Skeleton class="h-2.5 max-w-[520px] shrink-0 rounded-[0.1875rem] w-(--title-w)" style="--title-w: {width}%" />
          <span class="flex-1"></span>
          <Skeleton class="h-2.5 w-8 shrink-0 rounded-[0.1875rem]" />
        </div>
      {/each}
    </div>
  {/each}
</div>
