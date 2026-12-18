<script lang="ts">
  import { formatCostTick } from "./lib/format";
  import { formatSpend, type ProviderSpend, type SpendBucket } from "./lib/spend";
  import { bucketAt, bucketX, costY, labelledBuckets, spendLines, spendTicks } from "./lib/spend-graph";

  let { buckets, providers, heading }: { buckets: SpendBucket[]; providers: ProviderSpend[]; heading: string } = $props();

  const TOOLTIP_WIDTH_PX = 192;
  const plotId = $props.id();

  let width = $state(0);
  let height = $state(0);
  let pointed = $state<number | null>(null);

  const highest = $derived(Math.max(...buckets.flatMap((bucket) => providers.map((provider) => bucket.costs[provider.id]))));
  const ticks = $derived(spendTicks(highest));
  const frame = $derived({ width, height, topUsd: ticks.at(-1) ?? 1 });
  const lines = $derived(spendLines(buckets, providers.map((provider) => provider.id), frame));
  const colors = $derived(new Map(providers.map((provider) => [provider.id, provider.color])));
  const closedWidth = $derived(buckets.at(-1)?.isOpen ? bucketX(buckets.length - 2, buckets.length, width) : width);
  const pointedBucket = $derived(pointed === null ? null : (buckets[pointed] ?? null));
  const pointedX = $derived(bucketX(pointed ?? 0, buckets.length, width));
  const pointedCosts = $derived(
    pointedBucket
      ? providers
          .map((provider) => ({ ...provider, pointedUsd: pointedBucket.costs[provider.id] }))
          .filter((provider) => provider.pointedUsd > 0)
          .toSorted((a, b) => b.pointedUsd - a.pointedUsd)
      : [],
  );

  function move(event: KeyboardEvent): void {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    pointed = Math.min(buckets.length - 1, Math.max(0, (pointed ?? buckets.length) + step));
  }

  function point(event: PointerEvent & { currentTarget: HTMLElement }): void {
    const bounds = event.currentTarget.getBoundingClientRect();
    pointed = bucketAt(event.clientX - bounds.left, buckets.length, bounds.width);
  }
</script>

<section class="min-w-0">
  <h3 class="pb-4 text-workspace-chrome font-medium">{heading}</h3>
  <div class="flex">
    <div class="relative h-64 w-12 shrink-0 text-insights-chrome tabular-nums text-muted-foreground" aria-hidden="true">
      {#each ticks as tick (tick)}
        <span class="absolute left-0 -translate-y-1/2 whitespace-nowrap" style="top:{costY(tick, frame)}px">{formatCostTick(tick)}</span>
      {/each}
    </div>
    <div class="min-w-0 flex-1">
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div
        class="relative h-64 cursor-default touch-pan-y rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
        bind:clientWidth={width}
        bind:clientHeight={height}
        role="application"
        aria-label="{heading}. Use the arrow keys to read each point."
        aria-describedby="spend-reading"
        tabindex="0"
        onpointermove={point}
        onpointerdown={point}
        onpointerleave={() => (pointed = null)}
        onblur={() => (pointed = null)}
        onkeydown={move}
      >
        <svg class="absolute inset-0 size-full overflow-visible" aria-hidden="true">
          <defs>
            <clipPath id="{plotId}-closed"><rect x="-2" y="-2" width={closedWidth + 2} height={height + 4} /></clipPath>
            <clipPath id="{plotId}-open"><rect x={closedWidth} y="-2" width={Math.max(0, width - closedWidth + 2)} height={height + 4} /></clipPath>
          </defs>
          {#each ticks as tick (tick)}
            <line x1="0" x2={width} y1={costY(tick, frame)} y2={costY(tick, frame)} class="stroke-(--hairline)" stroke-width="1" shape-rendering="crispEdges" />
          {/each}
          <line x1="0" x2={width} y1={height} y2={height} class="stroke-(--hairline-strong)" stroke-width="1" shape-rendering="crispEdges" />
          {#if width > 0 && buckets.length > 1}
            {#each lines as line (line.id)}
              <path d={line.fill} style="fill:{colors.get(line.id)}" fill-opacity="0.09" />
            {/each}
            {#each lines as line (line.id)}
              <path d={line.stroke} class="fill-none" style="stroke:{colors.get(line.id)}" stroke-width="2" stroke-linejoin="round" clip-path="url(#{plotId}-closed)" />
              {#if closedWidth < width}
                <path d={line.stroke} class="fill-none" style="stroke:{colors.get(line.id)}" stroke-width="2" stroke-linejoin="round" stroke-dasharray="4 4" clip-path="url(#{plotId}-open)" />
              {/if}
            {/each}
          {/if}
          {#if pointedBucket}
            <line x1={pointedX} x2={pointedX} y1="0" y2={height} class="stroke-(--hairline-strongest)" stroke-width="1" shape-rendering="crispEdges" />
          {/if}
          {#each pointedCosts as provider (provider.id)}
            <circle cx={pointedX} cy={costY(provider.pointedUsd, frame)} r="4.5" class="fill-background" style="stroke:{provider.color}" stroke-width="2" />
          {/each}
          {#if buckets.length === 1}
            {#each providers as provider (provider.id)}
              <circle cx={width / 2} cy={costY(provider.costUsd, frame)} r="4" style="fill:{provider.color}" />
            {/each}
          {/if}
        </svg>
        {#if pointedBucket}
          <div
            class="pointer-events-none absolute top-0 z-10 flex w-48 flex-col gap-1 rounded-[10px] bg-(--solus-tx-card-bg) px-3 py-2.5 text-insights-table tabular-nums shadow-[shadow:0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_12%,transparent),0_8px_24px_-8px_color-mix(in_oklch,var(--foreground)_22%,transparent)]"
            style="left:{pointedX + TOOLTIP_WIDTH_PX + 14 > width ? pointedX - TOOLTIP_WIDTH_PX - 14 : pointedX + 14}px"
            aria-hidden="true"
          >
            <span class="flex justify-between gap-3 text-muted-foreground">
              {pointedBucket.label}{pointedBucket.isOpen ? ", so far" : ""}
              <span class="font-medium text-foreground">{formatSpend(pointedBucket.totalUsd)}</span>
            </span>
            {#if providers.length > 1}
              {#each pointedCosts as provider (provider.id)}
                <span class="flex items-center gap-2">
                  <span class="h-0.5 w-2.5 shrink-0 rounded-full" style="background:{provider.color}"></span>
                  <span class="min-w-0 flex-1 truncate">{provider.label}</span>
                  {formatSpend(provider.pointedUsd)}
                </span>
              {/each}
            {/if}
          </div>
        {/if}
      </div>
      <div class="relative h-6 text-insights-chrome tabular-nums text-muted-foreground" aria-hidden="true">
        {#each labelledBuckets(buckets.length, width) as index (index)}
          <span
            class="absolute top-2 whitespace-nowrap {buckets.length > 1 && index === 0 ? '' : buckets.length > 1 && index === buckets.length - 1 ? '-translate-x-full' : '-translate-x-1/2'}"
            style="left:{bucketX(index, buckets.length, width)}px">{buckets[index].label}</span
          >
        {/each}
      </div>
    </div>
  </div>
  <p id="spend-reading" class="sr-only" aria-live="polite">{pointedBucket ? `${pointedBucket.label}${pointedBucket.isOpen ? ", so far" : ""}: ${formatSpend(pointedBucket.totalUsd)}` : ""}</p>
</section>
