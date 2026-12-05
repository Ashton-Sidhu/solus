<script lang="ts">
  import { Skeleton } from "../ui/skeleton";


  const SECTIONS = [
    { heading: 44, lines: [97, 88, 71] },
    { heading: 33, lines: [93, 98, 82, 63] },
    { heading: 51, lines: [90, 95, 74] },
  ];
  const RAIL_TICKS = [74, 55, 64, 46, 59, 41];
</script>

<div
  class="relative flex h-full flex-col overflow-hidden bg-(--solus-container-bg) @container"
  role="status"
  aria-label="Loading plan"
>
  <header
    class="workspace-titlebar flex shrink-0 items-center h-(--solus-chrome-row-h,2.5rem) pl-[max(1.375rem,var(--solus-chrome-lead-inset,0px))]"
  >
    <span class="text-sm font-medium text-(--solus-text-primary)">
      Review Plan
    </span>
    <div class="min-w-4 flex-auto"></div>
    <div
      class="flex shrink-0 items-center gap-0.75 pr-[max(0.875rem,var(--solus-pane-chrome-inset,3.25rem))]"
      aria-hidden="true"
    >
      <Skeleton class="h-7 w-[5.375rem] rounded-[0.4375rem]" />
      <Skeleton class="h-7 w-[7rem] rounded-lg" />
      <Skeleton class="size-7 rounded-lg" />
      <Skeleton class="size-7 rounded-lg" />
    </div>
  </header>

  <div class="flex min-h-0 flex-1">
    <div
      class="ml-3 shrink-0 grow-0 basis-22 pt-10 pr-3.5 pb-8 @max-[45rem]:hidden @min-[90rem]:basis-38"
      aria-hidden="true"
    >
      <div class="flex flex-col gap-3">
        {#each RAIL_TICKS as tick, i (i)}
          <Skeleton
            class="h-1.5 rounded-full opacity-60"
            style="width:{tick}%;animation-delay:{i * 70}ms"
          />
        {/each}
      </div>
    </div>

    <div class="plan-skeleton-column flex min-w-0 flex-1 flex-col">
      <div class="min-h-0 flex-1 overflow-hidden [scrollbar-gutter:stable]">
        <div class="plan-skeleton-page">
          <div class="plan-skeleton-prose min-w-0 flex-1" aria-hidden="true">
            <Skeleton class="rounded-lg" style="height:2.53em;width:62%" />
            <div class="flex items-center gap-2" style="margin:0.42em 0 1.9em">
              <Skeleton class="rounded-full opacity-55" style="height:0.72em;width:5.5em" />
              <Skeleton class="rounded-full opacity-55" style="height:0.72em;width:4em" />
            </div>
            {#each SECTIONS as section, s (s)}
              <Skeleton
                class="rounded-md"
                style="height:1.63em;width:{section.heading}%;margin:1.9em 0 0.55em"
              />
              <div class="flex flex-col" style="gap:1.02em">
                {#each section.lines as line, l (l)}
                  <Skeleton
                    class="rounded-sm opacity-80"
                    style="height:0.7em;width:{line}%;animation-delay:{s * 90 + l * 60}ms"
                  />
                {/each}
              </div>
            {/each}
          </div>
        </div>
      </div>

      <div class="shrink-0 px-3 pt-2 pb-2 md:px-0 md:pb-3">
        <div
          class="plan-skeleton-composer flex min-h-[5.5rem] flex-col rounded-[1.375rem] border bg-(--solus-input-pill-bg) px-3.5 pt-1 pb-2"
          aria-hidden="true"
        >
          <div class="flex flex-1 items-center px-1">
            <Skeleton class="h-3 w-40 rounded-sm opacity-55" />
          </div>
          <div class="flex items-center gap-1">
            <Skeleton class="h-7 w-28 rounded-full opacity-70" />
            <Skeleton class="size-7 rounded-full opacity-70" />
            <div class="ml-auto flex items-center gap-1.5">
              <Skeleton class="h-7 w-[4.5rem] rounded-lg opacity-70" />
              <Skeleton class="h-7 w-[5.5rem] rounded-lg opacity-70" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>

<style>
  .plan-skeleton-column {
    --solus-doc-size: var(--text-body);
    --solus-doc-measure: clamp(66ch, 68cqi, 112ch);
    --solus-doc-rail-w: clamp(13.5rem, 26cqi, 18rem);
  }
  .plan-skeleton-page {
    display: flex;
    align-items: flex-start;
    width: min(100%, calc(var(--solus-doc-measure) + 7rem + var(--solus-doc-rail-w)));
    margin-inline: auto;
  }
  .plan-skeleton-prose {
    --doc-pad-x: 3.5rem;
    max-width: calc(var(--solus-doc-measure) + 2 * var(--doc-pad-x));
    margin-inline: auto;
    padding: 2.75rem var(--doc-pad-x) 4rem;
    font-size: var(--solus-doc-size);
  }
  .plan-skeleton-composer {
    max-width: min(var(--solus-doc-measure), calc(100% - 2.5rem));
    margin-inline: auto;
  }

  @container (max-width: 73.75rem) {
    .plan-skeleton-prose {
      --doc-pad-x: 2.5rem;
    }
  }
  @container (max-width: 56.25rem) {
    .plan-skeleton-prose {
      --doc-pad-x: 1.75rem;
    }
  }
  @container (max-width: 45rem) {
    .plan-skeleton-column {
      --solus-doc-size: var(--text-body);
    }
    .plan-skeleton-prose {
      --doc-pad-x: 1.375rem;
    }
  }
  @media (max-width: 767px) {
    .plan-skeleton-column {
      --solus-doc-size: var(--text-body);
    }
    .plan-skeleton-prose {
      padding-top: 1.25rem;
    }
  }
</style>
