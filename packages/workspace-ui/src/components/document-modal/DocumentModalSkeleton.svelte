<script lang="ts">
  import { Skeleton } from "../ui/skeleton";


  interface Props {
    title?: string;
    railWidth?: string;
  }

  let { title, railWidth = "18.8125rem" }: Props = $props();

  const SECTIONS = [
    { heading: 41, lines: [96, 89, 73] },
    { heading: 56, lines: [92, 97, 84, 66] },
    { heading: 35, lines: [91, 94, 78] },
  ];
  const RAIL_TICKS = [70, 58, 62, 44, 66, 49];
</script>

<div
  class="relative flex h-full flex-col overflow-hidden bg-(--solus-container-bg) @container"
  role="status"
  aria-label="Loading document"
>
  <header
    class="workspace-titlebar flex shrink-0 items-center gap-2.5 h-(--solus-chrome-row-h,2.5rem) pl-[max(1.375rem,var(--solus-chrome-lead-inset,0px))]"
  >
    {#if title}
      <span
        class="min-w-0 truncate text-workspace-chrome font-medium text-(--solus-text-primary)"
      >
        {title}
      </span>
    {:else}
      <Skeleton class="h-3 w-40 rounded-sm" />
    {/if}
    <div class="min-w-4 flex-auto"></div>
    <div
      class="flex shrink-0 items-center gap-1.5 pr-[max(0.875rem,var(--solus-pane-chrome-inset,3.25rem))]"
      aria-hidden="true"
    >
      <Skeleton class="h-6 w-[4.625rem] rounded-[0.375rem]" />
      <Skeleton class="size-6 rounded-[0.375rem]" />
      <Skeleton class="size-6 rounded-[0.375rem]" />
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

    <div class="doc-skeleton-column flex min-w-0 flex-1 flex-col" style:--solus-doc-rail-w={railWidth}>
      <div class="min-h-0 flex-1 overflow-hidden [scrollbar-gutter:stable]">
        <div class="doc-skeleton-page">
          <div class="doc-skeleton-prose min-w-0 flex-1" aria-hidden="true">
            <Skeleton class="rounded-lg" style="height:2.53em;width:58%" />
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
          <div class="doc-skeleton-rail" aria-hidden="true"></div>
        </div>
      </div>
    </div>
  </div>
</div>

<style>
  .doc-skeleton-column {
    --solus-doc-size: var(--text-body);
    --solus-doc-measure: clamp(66ch, 68cqi, 112ch);
  }
  .doc-skeleton-page {
    display: flex;
    align-items: flex-start;
    width: min(100%, calc(var(--solus-doc-measure) + 7rem + var(--solus-doc-rail-w, 0px)));
    margin-inline: auto;
  }
  .doc-skeleton-rail {
    flex: 0 0 var(--solus-doc-rail-w, 0px);
  }
  .doc-skeleton-prose {
    --doc-pad-x: 3.5rem;
    max-width: calc(var(--solus-doc-measure) + 2 * var(--doc-pad-x));
    padding: 2.75rem var(--doc-pad-x) 4rem;
    font-size: var(--solus-doc-size);
  }

  @container (max-width: 73.75rem) {
    .doc-skeleton-prose {
      --doc-pad-x: 2.5rem;
    }
  }
  @container (max-width: 56.25rem) {
    .doc-skeleton-prose {
      --doc-pad-x: 1.75rem;
    }
  }
  @container (max-width: 45rem) {
    .doc-skeleton-column {
      --solus-doc-size: var(--text-body);
    }
    .doc-skeleton-prose {
      --doc-pad-x: 1.375rem;
    }
  }
  @media (max-width: 767px) {
    .doc-skeleton-column {
      --solus-doc-size: var(--text-body);
    }
    .doc-skeleton-prose {
      padding-top: 1.25rem;
    }
  }
</style>
