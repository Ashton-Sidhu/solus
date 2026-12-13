<script lang="ts">
  import type { AppSummary } from "@solus/contracts/apps";
  import type { AppManageSection } from "../../../contexts/workspace/routing/route-registry";
  import { manageSectionGroups } from "../lib/app-manage";
  import OverviewSkeleton, { loadingRows } from "./overview/OverviewSkeleton.svelte";

  let { app, section }: { app: AppSummary | undefined; section: AppManageSection } = $props();

  const groups = manageSectionGroups();
</script>

<div class="flex h-full min-w-0 flex-col overflow-hidden" role="status" aria-busy="true" aria-label="Loading the Manage page">
  <div class="flex shrink-0 items-center gap-0.5 overflow-hidden px-3 pt-3 pb-1 @min-[72rem]/pane:hidden" aria-hidden="true">
    {#each groups as group, index (group.label)}
      {#if index > 0}<span class="w-3 shrink-0"></span>{/if}
      {#each group.sections as entry (entry.id)}
        <div class="flex h-8 shrink-0 items-center gap-2 px-2">
          <span class="size-4 rounded bg-(--wash-3)"></span>
          {#if entry.id === section}<span class="h-3.5 w-18 rounded bg-(--solus-surface-secondary)"></span>{/if}
        </div>
      {/each}
    {/each}
  </div>

  <div class="flex min-h-0 gap-7 pl-5 @max-[72rem]/pane:pl-0" aria-hidden="true">
    <div class="flex w-42 shrink-0 flex-col gap-4.5 pt-7 @max-[72rem]/pane:hidden">
      {#each groups as group (group.label)}
        <div class="flex flex-col gap-px">
          <span class="my-1 mb-2 ml-2.5 h-2.5 w-12 rounded bg-(--wash-3)"></span>
          {#each group.sections as entry (entry.id)}
            <div class="flex h-8 items-center rounded-[9px] px-2.5 pointer-coarse:h-10" class:bg-(--wash-3)={entry.id === section}>
              <span class="h-3 rounded bg-(--solus-surface-secondary)" style:width="{entry.label.length}ch"></span>
            </div>
          {/each}
        </div>
      {/each}
    </div>

    <div class="min-w-0 flex-1 pt-7 pr-6 @max-[72rem]/pane:px-5 @max-[72rem]/pane:pt-4">
      {#if section === "overview"}
        <OverviewSkeleton {app} />
      {:else}
        <div class="flex h-17 items-start pt-1">
          <span class="h-6 w-36 rounded-md bg-(--solus-surface-secondary)"></span>
        </div>
        {@render loadingRows(4)}
      {/if}
    </div>
  </div>
</div>
