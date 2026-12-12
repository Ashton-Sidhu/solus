<script lang="ts">
  import { CircleAlert as StaleIcon, CircleCheck as PassedIcon, CircleX as FailedIcon } from "@lucide/svelte";
  import type { AmountReading, TurnHeadline } from "../lib/turn-headline";
  import type { TurnStatusMark as StatusMark } from "../lib/turn-status";
  import TurnStatusMark from "../TurnStatusMark.svelte";

  interface Props {
    headline: TurnHeadline;
    status: StatusMark | null;
    lines: { additions: number; deletions: number } | null;
    onOpenStatus?: () => void;
    onOpenCheck: (spanId: string) => void;
    onOpenChanges: () => void;
  }

  let { headline, status, lines, onOpenStatus, onOpenCheck, onOpenChanges }: Props = $props();

  const RING_RADIUS = 6.5;
  const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

  const context = $derived(headline.context);
  const check = $derived(headline.check);
</script>

{#snippet amount(reading: AmountReading, label: string)}
  <span class="flex items-baseline gap-1.5 whitespace-nowrap" title={reading.note}>
    <span class="sr-only">{label}</span>
    <strong class="font-semibold">{reading.value}</strong>
    {#if reading.multiple}<span class="text-[color:color-mix(in_oklch,var(--warning)_62%,var(--foreground))]">{reading.multiple}</span>{/if}
  </span>
{/snippet}

<div class="flex min-h-5.5 flex-wrap items-center gap-x-6.5 gap-y-1 text-workspace-chrome leading-5 tabular-nums">
  {#if status}
    <button
      type="button"
      class="flex items-center gap-1.5 rounded-sm font-semibold whitespace-nowrap underline-offset-4 enabled:cursor-pointer enabled:hover:underline"
      style="color:{status.visual.color}"
      disabled={!onOpenStatus}
      title={onOpenStatus ? "Show the step that failed" : undefined}
      onclick={onOpenStatus}
    >
      <TurnStatusMark mark={status} />
      {status.label}
    </button>
  {/if}
  {@render amount(headline.duration, "Duration")}
  {#if headline.cost}{@render amount(headline.cost, "Cost")}{/if}
  {#if context}
    <span class="flex items-center gap-2 whitespace-nowrap" title={context.note}>
      <svg width="16" height="16" viewBox="0 0 16 16" class="-rotate-90" fill="none" stroke-width="3" aria-hidden="true">
        <circle cx="8" cy="8" r={RING_RADIUS} stroke="var(--wash-4)" />
        <circle cx="8" cy="8" r={RING_RADIUS} stroke="color-mix(in oklch, var(--foreground) 40%, transparent)" stroke-dasharray="{context.startShare * RING_LENGTH} {RING_LENGTH}" />
        <circle
          cx="8"
          cy="8"
          r={RING_RADIUS}
          stroke={context.isFull ? "var(--warning)" : "var(--foreground)"}
          stroke-dasharray="{context.addedShare * RING_LENGTH} {RING_LENGTH}"
          stroke-dashoffset={-context.startShare * RING_LENGTH}
        />
      </svg>
      <span><strong class="font-semibold">{context.value}</strong> <span class="text-muted-foreground">context</span></span>
    </span>
  {/if}
  {#if headline.cached}
    <span class="whitespace-nowrap"><strong class="font-semibold">{headline.cached}</strong> <span class="text-muted-foreground">cached</span></span>
  {/if}
  {#if check}
    {@const spanId = check.spanId}
    <button
      type="button"
      class="flex items-center gap-1.5 rounded-sm whitespace-nowrap underline-offset-4 enabled:cursor-pointer enabled:hover:underline"
      disabled={!spanId}
      title={check.note}
      onclick={() => spanId && onOpenCheck(spanId)}
    >
      {#if check.state === "passed"}
        <PassedIcon class="size-4 shrink-0 text-(--solus-status-complete)" strokeWidth={1.75} aria-hidden="true" />
      {:else if check.state === "failed"}
        <FailedIcon class="size-4 shrink-0 text-(--failure)" strokeWidth={1.75} aria-hidden="true" />
      {:else}
        <StaleIcon class="size-4 shrink-0 {check.state === 'stale' ? 'text-(--warning)' : 'text-muted-foreground'}" strokeWidth={1.75} aria-hidden="true" />
      {/if}
      <span class="text-muted-foreground">{check.label}{#if check.run}&nbsp;<strong class="font-semibold text-foreground">{check.run}</strong>{/if}</span>
    </button>
  {/if}
  {#if lines && lines.additions + lines.deletions > 0}
    <button type="button" class="flex cursor-pointer items-center gap-1.5 rounded-sm whitespace-nowrap underline-offset-4 hover:underline" aria-label="{lines.additions} lines added, {lines.deletions} lines removed. Show the changes." onclick={onOpenChanges}>
      <span class="text-(--solus-art-positive)">+{lines.additions.toLocaleString()}</span>
      <span class="text-(--solus-art-negative)">−{lines.deletions.toLocaleString()}</span>
    </button>
  {/if}
</div>
