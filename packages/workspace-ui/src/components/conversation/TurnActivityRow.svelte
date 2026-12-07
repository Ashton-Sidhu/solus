<script lang="ts">
  import type { ProviderStartup } from "@solus/contracts/provider-startup";
  import { providerStartupLabel } from "@solus/client-core/provider-startup";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { providerMark } from "../insights/lib/provider";
  import type { Snippet } from "svelte";
  import {
    RotateCcw as ArrowCounterClockwiseIcon,
    CircleAlert as WarningCircleIcon,
  } from "@lucide/svelte";
  import ActivityRow from "./ActivityRow.svelte";
  import { KIND_ICONS } from "./lib/activity-icons";
  import {
    activityKinds,
    formatActivityDuration,
    liveActivityLabel,
    liveToolStep,
    parseToolInput,
    toolPathsFromParsed,
    type BackgroundWait,
  } from "./lib/activity-summary";
  import { hasVisibleTurnBody, turnDurationMs, type Turn } from "./lib/turns";
  import type { TurnStartKind } from "@solus/contracts/types";
  import { liveActivityClock } from "../../lib/shared-clock";
  import { conversationIsVisible } from "./lib/conversation-visibility";
  import { liveActivityMark } from "./lib/live-activity-mark";
  import DotMatrix from "../ui/DotMatrix.svelte";

  interface Props {
    turn: Turn;
    live: boolean;
    activityLabel?: string;
    setupLabel?: string;
    providerStartup?: ProviderStartup | null;
    turnStart?: TurnStartKind | null;
    expanded: boolean;
    backgroundWait?: BackgroundWait | null;
    attempt?: number;
    onToggle: () => void;
    onRetry?: () => void;
    strip?: Snippet;
  }

  let {
    turn,
    live,
    activityLabel,
    setupLabel,
    providerStartup,
    turnStart = null,
    expanded,
    backgroundWait = null,
    attempt = 1,
    onToggle,
    onRetry,
    strip,
  }: Props = $props();

  const rowState = $derived(
    live ? "live" : turn.end?.kind === "failed" ? "failed" : "done",
  );
  const canExpand = $derived(hasVisibleTurnBody(turn));
  const kinds = $derived(activityKinds(turn.tools));

  const runningTool = $derived(
    turn.tools.find((t) => t.toolStatus === "running" && !t.subMessages),
  );
  const waiting = $derived(live && !runningTool);
  const startupMark = $derived(providerMark(providerStartup?.provider));

  let now = $state(Date.now());
  const onScreen = conversationIsVisible();
  $effect(() => {
    if (!live || !onScreen()) return;
    return liveActivityClock.subscribe((value) => {
      now = value;
    });
  });

  const settledDurationMs = $derived(turnDurationMs(turn));
  const durationMs = $derived(
    live ? Math.max(0, now - turn.startedAt) : settledDurationMs,
  );
  const duration = $derived(
    durationMs === null ? "" : formatActivityDuration(durationMs),
  );

  const showsBackgroundWait = $derived(
    live &&
      !runningTool &&
      !setupLabel &&
      !providerStartup &&
      backgroundWait !== null,
  );
  const runningStep = $derived(
    runningTool
      ? liveToolStep(runningTool.toolName || "Tool", runningTool.toolInput)
      : null,
  );
  const liveLabel = $derived(
    runningStep
      ? runningStep.label
      : (setupLabel ??
          (providerStartup
            ? providerStartupLabel(providerStartup)
            : undefined) ??
          backgroundWait?.label ??
          liveActivityLabel(
            activityLabel,
            durationMs ?? 0,
            turn.tools.length > 0,
            turnStart,
          )),
  );
  const liveMark = $derived(
    liveActivityMark({
      runningToolName: runningTool ? runningTool.toolName || "Tool" : null,
      activityLabel,
      isStarting: !!setupLabel,
      backgroundWait: showsBackgroundWait ? backgroundWait : null,
    }),
  );
  const liveTarget = $derived(
    showsBackgroundWait
      ? (backgroundWait?.command ?? "")
      : (runningStep?.target ?? ""),
  );

  const filesTouched = $derived.by(() => {
    if (!turn.end) return 0;
    const paths = new Set<string>();
    for (const tool of turn.tools) {
      if (!tool.toolInput) continue;
      const parsed = parseToolInput(tool.toolInput);
      if (!parsed) continue;
      for (const path of toolPathsFromParsed(parsed)) paths.add(path);
    }
    return paths.size;
  });

  const RETRY_LABEL = "Retry from your message";
</script>

{#snippet liveTargetText()}{liveTarget}{/snippet}

{#snippet rowRetry()}
  <button type="button" class="turn-action" onclick={onRetry}>
    <ArrowCounterClockwiseIcon size={11} />{RETRY_LABEL}
  </button>
{/snippet}

<ActivityRow
  {expanded}
  onToggle={canExpand ? onToggle : undefined}
  stacked={rowState === "failed"}
  glyphClass={rowState === "failed" ? "is-destructive" : ""}
  target={rowState === "live" && liveTarget ? liveTargetText : undefined}
  actions={rowState === "failed" && onRetry ? rowRetry : undefined}
  {strip}
  testid="turn-row-{rowState}"
>
  {#snippet glyph()}
    {#if rowState === "live"}
      {#if startupMark}
        <ProviderMark mark={startupMark} transparent />
      {:else}
        <span class="flex items-center text-(--solus-status-working)" aria-hidden="true"><DotMatrix mark={liveMark} /></span>
      {/if}
    {:else if rowState === "failed"}
      <WarningCircleIcon size={14} />
    {:else}
      {#each kinds as kind (kind)}
        {@const Glyph = KIND_ICONS[kind]}
        <Glyph size={14} />
      {/each}
    {/if}
  {/snippet}

  {#snippet label()}
    {#if rowState === "live"}
      <span class:activity-shimmer={!waiting}>{liveLabel}</span>
    {:else if rowState === "done"}
      Worked{duration ? " for " : ""}<span class="turn-figure">{duration}</span>
    {:else}
      <span class="turn-lines">
        <span class="turn-ended-label">Failed</span>
        {#if turn.end?.detail}
          <span class="turn-error">{turn.end.detail}</span>
        {/if}
        {#if filesTouched > 0}
          <span class="turn-survived font-mono"
            >{filesTouched} file{filesTouched === 1 ? "" : "s"} changed</span
          >
        {/if}
      </span>
    {/if}
  {/snippet}

  {#snippet rail()}
    {#if attempt > 1}
      <span>attempt {attempt}</span>
    {/if}
    {#if rowState !== "done"}
      <span class="activity-rail-time">{duration}</span>
    {/if}
  {/snippet}
</ActivityRow>

<style>
  .turn-figure {
    color: var(--solus-text-primary);
  }

  .turn-lines {
    display: flex;
    flex-direction: column;
    gap: 0.1875rem;
  }

  .turn-ended-label {
    color: var(--solus-text-primary);
  }

  .turn-survived {
    font-size: var(--text-transcript-meta);
    color: var(--muted-foreground);
    opacity: 0.7;
  }

  .turn-error {
    max-width: 100%;
    color: var(--solus-text-primary);
    font-size: var(--text-transcript-card);
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    text-wrap: pretty;
  }

  .turn-action {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.375rem;
    border: none;
    border-radius: 0.375rem;
    background: color-mix(in oklch, var(--foreground) 6%, transparent);
    padding: 0.1875rem 0.5625rem;
    color: var(--solus-text-primary);
    font-size: var(--text-transcript-meta);
    font-weight: 400;
    cursor: pointer;
    transition:
      background var(--duration-quick) var(--ease-premium),
      scale var(--duration-quick) var(--ease-premium);
  }

  .turn-action:hover {
    background: color-mix(in oklch, var(--foreground) 10%, transparent);
  }

  .turn-action:active {
    scale: 0.96;
  }

  .turn-action:focus-visible {
    outline: 0.125rem solid var(--solus-accent-border-medium);
    outline-offset: 0.125rem;
  }
</style>
