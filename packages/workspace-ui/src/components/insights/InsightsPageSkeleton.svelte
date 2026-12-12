<script lang="ts">
  import { Skeleton } from "../ui/skeleton";
  import PageCrumbLine from "../ui/list-page/PageCrumbLine.svelte";
  import InsightsResultSkeleton from "./InsightsResultSkeleton.svelte";
</script>

{#snippet windowControls()}
  <Skeleton class="size-6.5 rounded-full opacity-40" />
{/snippet}

<div
  class="@container relative flex h-full w-full flex-col overflow-hidden bg-background text-insights-chrome text-foreground"
  role="status"
  aria-busy="true"
  aria-label="Loading insights"
>
  <div class="mx-auto w-full max-w-[72rem] shrink-0 px-8 @min-[90rem]:max-w-[82rem] @min-[110rem]:max-w-[94rem] @max-[44rem]:px-5 @max-[34rem]:px-4">
  <header
    class="workspace-titlebar box-content flex h-[31px] shrink-0 items-center pt-[42px] pb-2 pointer-coarse:h-9 @max-[30rem]/pane:h-11! @max-[30rem]/pane:pb-2.5!"
  >
    <PageCrumbLine page="insights" actions={windowControls} />
  </header>
  <div class="pb-5 @max-[34rem]:pb-3.5">
    <div class="flex h-10 items-center gap-7 border-b border-(--hairline-strong) pl-2.5 pointer-coarse:h-11" aria-hidden="true">
      <Skeleton class="h-3.5 w-16 rounded opacity-55" />
      <Skeleton class="h-3.5 w-15 rounded opacity-45" />
      <Skeleton class="h-3.5 w-14 rounded opacity-45" />
      <span class="flex-1"></span>
      <Skeleton class="mr-2.5 h-3 w-24 rounded opacity-45" />
    </div>
  </div>
  </div>

  <div class="mx-auto flex min-h-0 w-full max-w-[72rem] flex-1 flex-col gap-5 px-8 pb-4.5 @min-[90rem]:max-w-[82rem] @min-[110rem]:max-w-[94rem] @max-[44rem]:px-5 @max-[34rem]:gap-3.5 @max-[34rem]:px-4">
    <section class="shrink-0 rounded-xl shadow-[0_0_0_1px_var(--hairline)]" aria-hidden="true">
      <div class="flex h-11.5 items-center gap-2.5 px-1.75">
        <Skeleton class="h-8 w-21 shrink-0 rounded-lg opacity-55" />
        <Skeleton class="h-3 min-w-0 flex-1 rounded opacity-40" />
        <Skeleton class="size-8 shrink-0 rounded-lg opacity-55" />
      </div>
    </section>

    <InsightsResultSkeleton />
  </div>
</div>
