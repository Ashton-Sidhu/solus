<script lang="ts">
  import type { MetricsSessionSummary } from "@solus/contracts/observability-types";
  import CopyButton from "../ui/CopyButton.svelte";
  import * as TooltipUI from "../ui/tooltip";
  import { formatCost, formatDuration, formatTokens, shortId } from "./lib/format";
  import { scrollListToRow, type SessionSummaryView } from "./lib/session-summary";
  import SessionTurnTooltip from "./SessionTurnTooltip.svelte";

  interface Props {
    session: MetricsSessionSummary;
    view: SessionSummaryView;
    sessionName: string | null;
    taskTitle: string | null;
    currentTraceId: string;
    onOpenTurn?: (traceId: string) => void;
    onOpenTask?: () => void;
  }

  let {
    session,
    view,
    sessionName,
    taskTitle,
    currentTraceId,
    onOpenTurn,
    onOpenTask,
  }: Props = $props();

  const totalTokens = $derived(session.totalInputTokens + session.totalOutputTokens);

  let list = $state<HTMLElement | null>(null);
  $effect(() => {
    const id = currentTraceId;
    if (!list) return;
    const row = list.querySelector<HTMLElement>(`[data-trace="${CSS.escape(id)}"]`);
    if (row) scrollListToRow(list, row);
  });
</script>

<section
  class="overflow-hidden rounded-xl bg-card text-insights-chrome shadow-[shadow:var(--insights-card-shadow)]"
  aria-label="Session"
>
  <header class="flex flex-col gap-0.5 pt-2 pr-3 pb-1.5 pl-4">
    <div class="flex h-7 min-w-0 items-baseline gap-2">
      <h2 class="m-0 shrink-0 text-insights-summary font-medium">Session</h2>
      <span class="shrink-0 tabular-nums text-muted-foreground"
        >Turn {view.position || "—"} of {view.turnCount}</span
      >
    </div>
    <div class="flex min-w-0 items-center gap-1.5">
      <button
        type="button"
        class="min-w-0 truncate border-0 bg-transparent p-0 text-left text-insights-summary decoration-muted-foreground/50 underline-offset-4 transition-colors enabled:cursor-pointer enabled:hover:underline focus-visible:rounded-sm focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[color-mix(in_oklch,var(--primary)_45%,transparent)]"
        title={onOpenTask ? "Open issue in the trailing pane" : undefined}
        disabled={!onOpenTask}
        onclick={onOpenTask}
      >{taskTitle ?? sessionName ?? shortId(session.sessionId)}</button
      >
      <CopyButton text={session.sessionId} title="Copy the session id {shortId(session.sessionId)}" iconOnly />
    </div>
    <span class="truncate tabular-nums text-muted-foreground" title="Session duration, cost, and tokens"
      >{formatDuration(session.totalDurationMs)} · {formatCost(session.totalCostUsd)} · {formatTokens(
        totalTokens,
      )} tokens</span
    >
  </header>

  <div
    class="scrollbar-on-hover flex max-h-[6.25rem] min-w-0 flex-col gap-px overflow-y-auto overscroll-contain px-2 pb-2 text-insights-summary [@media(min-height:1000px)]:max-h-[9.75rem]"
    bind:this={list}
  >
    {#each view.rows as row (row.traceId)}
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props })}
            <button
              {...props}
              type="button"
              data-trace={row.traceId}
              class="flex h-7 w-full shrink-0 items-center gap-3 overflow-hidden rounded-md px-2 text-left transition-colors select-none focus-visible:outline-1 focus-visible:outline-offset-[-1px] focus-visible:outline-[color-mix(in_oklch,var(--primary)_45%,transparent)] {row.isCurrent
                ? 'bg-[var(--wash-3)]'
                : onOpenTurn ? 'cursor-pointer hover:bg-[var(--wash-2)]' : ''}"
              aria-current={row.isCurrent ? "true" : undefined}
              aria-disabled={onOpenTurn ? undefined : "true"}
              onclick={() => onOpenTurn?.(row.traceId)}
            >
              <span
                class="w-5 shrink-0 text-right text-insights-chrome text-muted-foreground tabular-nums">{row.turnNumber}</span
              >
              <span
                class="min-w-0 flex-1 truncate {row.isCurrent
                  ? 'text-foreground'
                  : 'text-muted-foreground'}">{row.title}</span
              >
              <span
                class="w-12 shrink-0 text-right text-insights-chrome text-muted-foreground tabular-nums"
                >{row.tokens == null ? "" : formatTokens(row.tokens)}</span
              >
              <span
                class="w-12 shrink-0 text-right text-insights-chrome tabular-nums {row.failed
                  ? 'text-(--failure)'
                  : row.isCurrent
                    ? 'text-foreground'
                    : 'text-muted-foreground'}">{formatDuration(row.durationMs)}</span
              >
            </button>
          {/snippet}
        </TooltipUI.Trigger>
        <SessionTurnTooltip {row} />
      </TooltipUI.Root>
    {/each}
  </div>
</section>
