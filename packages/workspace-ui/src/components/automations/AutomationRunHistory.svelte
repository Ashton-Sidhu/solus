<script lang="ts">
  import { ChevronRight as CaretRightIcon, CircleCheck, CircleStop, CircleX, Clock } from "@lucide/svelte";
  import type { AutomationRun } from "@solus/contracts/types";
  import {
    RUN_STATUS_META,
    runDate,
    runDuration,
    relativeTime,
  } from "./lib/automation-format";
  import { LABEL, ROW_BUTTON, VALUE } from "./lib/rail-styles";
  import { worktreeDisplayName } from "../../lib/git-context";

  interface Props {
    runs: AutomationRun[];
    expanded: boolean;
    onToggle: () => void;
    onOpen: (run: AutomationRun) => void;
  }
  let { runs, expanded, onToggle, onOpen }: Props = $props();

  const STATUS_ICONS = {
    running: Clock,
    succeeded: CircleCheck,
    failed: CircleX,
    skipped: CircleStop,
    cancelled: CircleStop,
  };
  const COLLAPSED_RUN_COUNT = 5;
  const visibleRuns = $derived(expanded ? runs : runs.slice(0, COLLAPSED_RUN_COUNT));
  const hiddenCount = $derived(Math.max(0, runs.length - COLLAPSED_RUN_COUNT));
</script>

<div class="flex min-w-0 flex-col">
  <div class="menu-heading flex items-baseline justify-between gap-2.5">
    <span>History</span>
    {#if runs.length > 0}
      <span class="font-normal tracking-normal normal-case">
        {runs.length}
        {runs.length === 1 ? "run" : "runs"}
      </span>
    {/if}
  </div>

  {#if runs.length === 0}
    <p class="m-0 px-2.5 py-1.5 text-xs leading-normal text-(--solus-text-tertiary)">
      No runs yet. Use Run now to test it.
    </p>
  {:else}
    <ul class="m-0 flex list-none flex-col p-0" role="list">
      {#each visibleRuns as run (run.id)}
        {@const status = run.queued ? { label: "Queued", tone: "running" } : RUN_STATUS_META[run.status]}
        {@const StatusIcon = STATUS_ICONS[run.status]}
        {@const error = run.status === "failed" ? run.error?.split("\n", 1)[0] : undefined}
        <li class="min-w-0">
          <button
            type="button"
            class={ROW_BUTTON}
            title={run.branch ? `Changes from this run live on branch ${worktreeDisplayName(run.branch)}` : undefined}
            onclick={() => onOpen(run)}
            disabled={!run.sessionId}
          >
            <span
              class="inline-flex shrink-0 text-(--solus-text-tertiary) data-[tone=running]:text-(--solus-status-running) data-[tone=success]:text-(--solus-status-complete) data-[tone=error]:text-(--failure)"
              data-tone={status.tone}
              title={status.label}
            >
              <StatusIcon size={16} aria-hidden="true" />
              <span class="sr-only">{status.label}</span>
            </span>
            <span class="{VALUE} flex-1 {error ? 'text-(--failure)' : ''}">{run.queued || run.status === "skipped" ? status.label : error || runDuration(run)}</span>
            <span class="shrink-0 text-xs tabular-nums text-(--solus-text-tertiary)">
              {runDate(run.startedAt) || relativeTime(run.startedAt)}
            </span>
          </button>
        </li>
      {/each}
    </ul>

    {#if hiddenCount > 0}
      <button type="button" class={ROW_BUTTON} onclick={onToggle} aria-expanded={expanded}>
        <span class="{LABEL} flex-1">Older runs</span>
        <span class="shrink-0 text-(--solus-text-tertiary)">{hiddenCount}</span>
        <CaretRightIcon size={11} class="shrink-0 text-(--solus-text-tertiary) transition-transform duration-150 {expanded ? 'rotate-90' : ''}" />
      </button>
    {/if}
  {/if}
</div>
