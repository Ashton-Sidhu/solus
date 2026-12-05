<script lang="ts">
  import { Skeleton } from "../skeleton";
  import type { NavPage } from "../../../lib/page-nav";
  import ListSkeleton from "./ListSkeleton.svelte";
  import PageCrumbLine from "./PageCrumbLine.svelte";

  interface Props {
    page: NavPage;
    label: string;
    hasViewSwitcher?: boolean;
    hasRefresh?: boolean;
    hasPrimaryAction?: boolean;
    filterSlots?: number;
    toolbarFilters?: boolean;
    identWidth?: number;
    plan?: number[][];
  }

  let {
    page,
    label,
    hasViewSwitcher = true,
    hasRefresh = true,
    hasPrimaryAction = false,
    filterSlots = 2,
    toolbarFilters = false,
    identWidth = 62,
    plan,
  }: Props = $props();
</script>

{#snippet windowControls()}
  {#if hasRefresh}
    <Skeleton class="h-[26px] w-28 rounded-full opacity-45" />
  {/if}
  <Skeleton class="size-[26px] rounded-full opacity-40" />
{/snippet}

<div
  class="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background"
  role="status"
  aria-busy="true"
  aria-label={label}
>
  <div
    class="mx-auto flex min-h-0 w-full max-w-[72rem] flex-1 flex-col px-8 @min-[90rem]:max-w-[82rem] @min-[110rem]:max-w-[94rem] @max-[44rem]:px-5 @max-[34rem]:px-4"
  >
    <div
      class="box-content flex h-[31px] shrink-0 items-center pt-[42px] pb-[13px] pointer-coarse:h-9 @max-[30rem]/pane:h-11! @max-[30rem]/pane:pb-2.5!"
    >
      <PageCrumbLine {page} actions={windowControls} />
    </div>

    <div
      aria-hidden="true"
      class="box-content flex shrink-0 items-center gap-2 {toolbarFilters
        ? 'h-8 pb-[14px]'
        : 'h-[30px] pb-[14px]'}"
    >
      {#if hasViewSwitcher}
        <Skeleton class="h-[30px] w-48 shrink-0 rounded-full opacity-60" />
      {/if}
      <Skeleton class="min-w-0 flex-1 rounded-lg opacity-55 {toolbarFilters ? 'h-8' : 'h-7'}" />
      {#each Array(filterSlots) as _, index (index)}
        <Skeleton
          class="shrink-0 rounded-lg opacity-45 {toolbarFilters ? 'h-8' : 'h-7'} {index === 0
            ? 'w-20 @max-[34rem]:hidden'
            : 'w-16 @max-[44rem]:hidden'}"
        />
      {/each}
      {#if hasPrimaryAction}
        <Skeleton
          class="h-[30px] w-32 shrink-0 rounded-lg opacity-60"
        />
      {/if}
    </div>

    <div class="min-h-0 flex-1 overflow-hidden" aria-hidden="true">
      <ListSkeleton {identWidth} {plan} />
    </div>
  </div>
</div>
