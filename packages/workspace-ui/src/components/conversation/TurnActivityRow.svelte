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
    type BackgroundWait,
  } from "./lib/activity-summary";
  import { hasVisibleTurnBody, turnDurationMs, turnStop, type Turn } from "./lib/turns";
  import { turnStopper } from "@solus/client-core/turn-end";
  import { presenceStore } from "../../contexts/presence/presence.store.svelte";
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
    serverId?: string;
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
    serverId,
  }: Props = $props();

  const rowState = $derived(
    live ? "live" : turn.end?.kind === "failed" ? "failed" : "done",
  );
  const stop = $derived(live ? null : turnStop(turn));
  const stopper = $derived(stop && turnStopper(stop, serverId ? presenceStore.currentUserId(serverId) : null));
  const stopperName = $derived(stopper?.isYou ? "You" : stopper?.name);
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

  const RETRY_LABEL = "Retry";
</script>

{#snippet liveTargetText()}{liveTarget}{/snippet}

{#snippet failedDetail()}{turn.end?.detail}{/snippet}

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
  target={rowState === "live" && liveTarget
    ? liveTargetText
    : rowState === "failed" && turn.end?.detail
      ? failedDetail
      : undefined}
  multilineTarget={rowState === "failed"}
  proseTarget={rowState === "failed"}
  foregroundTarget={rowState === "failed"}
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
    {:else if rowState === "done" && stop}
      {stopperName ? `${stopperName} stopped` : "Stopped"}{duration ? " after " : stopperName ? " this response" : ""}<span class="turn-figure">{duration}</span>
    {:else if rowState === "done"}
      Worked{duration ? " for " : ""}<span class="turn-figure">{duration}</span>
    {:else}
      <span class="turn-ended-label">Failed</span>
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

  .turn-ended-label {
    color: var(--solus-text-primary);
  }

  .turn-action {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.375rem;
    border: none;
    border-radius: 0.375rem;
    background: color-mix(in oklch, var(--foreground) 6%, transparent);
    margin-block: -0.1875rem;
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
