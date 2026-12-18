<script module lang="ts">
  export { loadingMetrics, loadingRows };
</script>

<script lang="ts">
  import type { AppSummary } from "@solus/contracts/apps";

  let { app }: { app: AppSummary | undefined } = $props();
</script>

{#snippet loadingMetrics(showChart: boolean)}
  <div class="flex flex-wrap items-end gap-x-9 gap-y-4" aria-hidden="true">
    <span class="my-1 h-8 w-20 rounded-md bg-(--solus-surface-secondary)"></span>
    {#each ["w-10", "w-12", "w-12", "w-20"] as width}
      <div class="flex h-11 flex-col justify-center gap-2.5 {width}">
        <span class="h-2.5 w-2/3 rounded bg-(--wash-3)"></span>
        <span class="h-3.5 rounded bg-(--solus-surface-secondary)"></span>
      </div>
    {/each}
  </div>
  {#if showChart}
    <div class="flex flex-col gap-1.5" aria-hidden="true">
      <div class="flex h-16 items-end gap-1">
        {#each { length: 24 } as _}
          <span class="h-full flex-1 rounded-t-[3px] bg-(--wash-3)"></span>
        {/each}
      </div>
      <div class="flex h-4 items-center justify-between">
        <span class="h-2.5 w-12 rounded bg-(--wash-3)"></span>
        <span class="h-2.5 w-7 rounded bg-(--wash-3)"></span>
      </div>
    </div>
  {/if}
{/snippet}

{#snippet loadingRows(count: number)}
  {#each { length: count } as _, index}
    <div class="flex h-10.5 items-center justify-between gap-3 border-t border-[var(--hairline)] px-2.5 pointer-coarse:h-12" aria-hidden="true">
      <span class="h-3 rounded bg-(--wash-3) {index % 2 ? 'w-1/4' : 'w-1/3'}"></span>
      <span class="h-3 w-1/5 max-w-24 rounded bg-(--wash-3)"></span>
    </div>
  {/each}
{/snippet}

{#snippet table(rows: number)}
  <div>
    <div class="flex h-8 items-start justify-between px-2.5 pt-1">
      <span class="h-3.5 w-24 rounded bg-(--solus-surface-secondary)"></span>
      <span class="h-3 w-16 rounded bg-(--wash-3)"></span>
    </div>
    {@render loadingRows(rows)}
  </div>
{/snippet}

<div class="flex flex-col gap-8">
  <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
    <div class="flex min-w-48 flex-1 items-center gap-3">
      <span class="size-4 rounded-full bg-(--solus-surface-secondary)"></span>
      <span class="h-3 w-10 rounded bg-(--wash-3)"></span>
      <span class="h-3 w-24 rounded bg-(--wash-3)"></span>
    </div>
    <div class="flex items-center gap-1.5">
      <span class="size-7 rounded-full bg-(--wash-3)"></span>
      <span class="h-7 w-13 rounded-full bg-(--wash-3)"></span>
      {#if app?.hasUi !== false}<span class="h-7 w-26 rounded-full bg-(--solus-surface-secondary)"></span>{/if}
    </div>
  </div>

  {#if app?.activeVersion !== null || app.buildingVersion !== null}
    <div class="flex flex-col gap-3.5">
      <span class="my-1 h-3.5 w-32 rounded bg-(--solus-surface-secondary)"></span>
      {@render loadingMetrics(app?.calls24h !== 0)}
    </div>

    <div class="flex items-start gap-10 @max-[56rem]/pane:flex-col @max-[56rem]/pane:gap-8">
      <div class="flex min-w-0 flex-1 flex-col gap-8 @max-[56rem]/pane:w-full">
        {@render table(app?.calls24h === 0 ? 1 : 3)}
        {@render table(Math.min(app?.latestVersion ?? 3, 3))}
      </div>
      <div class="w-75 shrink-0 @max-[56rem]/pane:w-full">
        {@render table(3)}
      </div>
    </div>
  {/if}

  <div class="grid grid-cols-3 gap-6 pt-4 @max-[56rem]/pane:grid-cols-1 @max-[56rem]/pane:gap-8">
    {#each { length: 3 } as _}
      <div class="flex flex-col gap-3">
        <span class="h-3.5 w-16 rounded bg-(--solus-surface-secondary)"></span>
        <span class="h-3 w-4/5 rounded bg-(--wash-3)"></span>
        <span class="h-3 w-3/5 rounded bg-(--wash-3)"></span>
      </div>
    {/each}
  </div>
</div>
