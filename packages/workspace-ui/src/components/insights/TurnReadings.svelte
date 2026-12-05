<script lang="ts">
  import type { Snippet } from "svelte";
  import type { MetricsSessionSummary, MetricsSpan, MetricsTurnTrace } from "@solus/contracts/observability-types";
  import {
    ArrowDown as BelowIcon,
    ArrowUp as AboveIcon,
    Check as CheckIcon,
    CircleX as FailedIcon,
    Minus as EvenIcon,
    TriangleAlert as AlertIcon,
  } from "@lucide/svelte";
  import { formatClock, formatDuration, singleLine } from "./lib/format";
  import { modelName, providerMark, providerName } from "./lib/provider";
  import { firstFailingSpanId, annotateStats, cacheEconomics, contextGrowth, turnFindings, type TurnBaseline } from "./lib/turn-analysis";
  import { hasInternalRows, SOLUS_INTERNAL_KINDS, type TraceView } from "./lib/waterfall";
  import { sessionSummaryView } from "./lib/session-summary";
  import { coverageReadings, type CoverageReadingId } from "./lib/coverage-readings";
  import { statColor, turnAttributes, turnStats, type StatVerdictGlyph } from "./lib/turn-attributes";
  import { turnVerification } from "./lib/turn-verification";
  import { turnTranscript } from "./lib/turn-transcript";
  import { insightsStore, type TurnChangeReading } from "./insights.store.svelte";
  import { Switch } from "../ui/switch";
  import ProviderMark from "../ui/ProviderMark.svelte";
  import CoverageReadingMenu from "./CoverageReadingMenu.svelte";
  import SessionSummary from "./SessionSummary.svelte";
  import TraceCoverage from "./TraceCoverage.svelte";
  import TraceWaterfall from "./TraceWaterfall.svelte";
  import TurnAttributes from "./TurnAttributes.svelte";
  import TurnFindings from "./TurnFindings.svelte";
  import TurnResult from "./TurnResult.svelte";
  import TurnToolTotals from "./TurnToolTotals.svelte";
  import TurnTranscript from "./TurnTranscript.svelte";

  interface Props {
    trace: MetricsTurnTrace;
    view: TraceView;
    root: MetricsSpan;
    isLive: boolean;
    session: MetricsSessionSummary | null;
    sessionName: string | null;
    taskTitle: string | null;
    baselines: TurnBaseline[];
    prompts: Map<string, string>;
    change: TurnChangeReading | null;
    showResult: boolean;
    loadRepoFiles: (repoRoot: string) => Promise<readonly string[] | null>;
    spanId: string | null;
    actions?: Snippet;
    onOpenSpan: (spanId: string) => void;
    onOpenTurn?: (traceId: string) => void;
    onOpenTask?: (taskId: string) => void;
    onOpenSessionTask?: () => void;
  }

  let {
    trace,
    view,
    root,
    isLive,
    session,
    sessionName,
    taskTitle,
    baselines,
    prompts,
    change,
    showResult,
    loadRepoFiles,
    spanId,
    actions,
    onOpenSpan,
    onOpenTurn,
    onOpenTask,
    onOpenSessionTask,
  }: Props = $props();

  const VERDICT_ICONS = {
    up: AboveIcon,
    down: BelowIcon,
    even: EvenIcon,
    check: CheckIcon,
    alert: AlertIcon,
    failed: FailedIcon,
  } satisfies Record<StatVerdictGlyph, typeof AboveIcon>;

  const traceId = $derived(trace.traceId);
  const prompt = $derived(String(root.attrs.prompt ?? ""));
  const transcript = $derived(turnTranscript(root));

  const deepLinkedSpanKind = $derived(
    spanId ? (trace.spans.find((span) => span.spanId === spanId)?.kind ?? null) : null,
  );
  const showInternals = $derived(
    insightsStore.showSolusInternals ||
      (deepLinkedSpanKind !== null && SOLUS_INTERNAL_KINDS.has(deepLinkedSpanKind)),
  );
  const offersInternals = $derived(hasInternalRows(view));

  const landingSpanId = $derived(spanId ?? (root.status === "error" ? firstFailingSpanId(view) : null));

  const findings = $derived(turnFindings(root, view, trace, session));
  const stats = $derived(
    annotateStats(turnStats(root, view), baselines, cacheEconomics(root), contextGrowth(root, session)),
  );
  const coverage = $derived(coverageReadings(root, view));
  let coverageReadingId = $state<CoverageReadingId>("kind");
  const activeCoverage = $derived(
    coverage.find((reading) => reading.id === coverageReadingId) ?? coverage[0] ?? null,
  );
  const verification = $derived(turnVerification(trace.spans));
  const attributeGroups = $derived(turnAttributes(root, view));
  const sessionView = $derived(session ? sessionSummaryView(session, prompts, traceId, sessionName) : null);
</script>

<div class="mx-auto flex w-full max-w-[87.5rem] flex-col gap-4 pt-2 pb-16">
  <div class="flex items-start justify-between gap-x-6">
    <div class="flex min-w-0 flex-[1_1_0%] flex-col gap-1.5">
      <h1
        class="m-0 max-w-[72ch] truncate text-h3 leading-[1.4] font-medium select-text"
        title={singleLine(prompt)}
      >
        {singleLine(prompt) || "This turn recorded no prompt text"}
      </h1>
      <span
        class="flex flex-wrap items-center gap-1.5 text-insights-chrome text-muted-foreground select-text"
      >
        {formatClock(root.startedAt)} ·
        <span
          class="inline-flex items-center gap-1 text-foreground"
          title="{providerName(root.provider) ?? 'Unknown provider'}{root.model ? ` · ${root.model}` : ''}"
        >
          <ProviderMark mark={providerMark(root.provider)} size={12} />
          {modelName(root.provider, root.model) ?? providerName(root.provider) ?? "Unknown model"}
        </span>
        · {root.origin ?? "typed"} · {formatDuration(view.totalMs)}
        {#if view.queuedMs > 0}
          · waited {formatDuration(view.queuedMs)} in the queue first
        {/if}
      </span>
    </div>
    {#if actions}
      <div class="flex shrink-0 items-center gap-2 select-none" role="group" aria-label="Open elsewhere">
        {@render actions()}
      </div>
    {/if}
  </div>

  {#if stats.length > 0}
    <dl
      class="m-0 grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-1 rounded-xl bg-card p-1 shadow-[shadow:var(--insights-card-shadow)]"
    >
      {#each stats as stat (stat.label)}
        {@const color = statColor(stat)}
        <div class="flex min-w-0 flex-col gap-1 rounded-lg px-3.5 py-2.5" title={stat.note}>
          <dt class="flex min-w-0 items-center justify-between gap-2 text-insights-chrome text-muted-foreground">
            <span class="truncate">{stat.label}</span>
            {#if stat.verdict}
              {@const VerdictIcon = VERDICT_ICONS[stat.verdict.glyph]}
              <span
                class="flex size-5 shrink-0 items-center justify-center rounded-full"
                style:color={color ?? "var(--muted-foreground)"}
                style:background-color={color
                  ? `color-mix(in srgb, ${color} 14%, transparent)`
                  : "var(--wash-2)"}
                role="img"
                aria-label={stat.verdict.label}
                title={stat.verdict.label}
              >
                <VerdictIcon size={12} strokeWidth={1.5} aria-hidden="true" />
              </span>
            {/if}
          </dt>
          <dd class="m-0 truncate text-insights-summary-heading font-medium tabular-nums text-foreground">
            {stat.value}
          </dd>
          <dd class="relative m-0 h-1 rounded-full {stat.meter ? 'bg-[var(--wash-3)]' : ''}" aria-hidden="true">
            {#if stat.meter}
              <span
                class="absolute inset-y-0 left-0 rounded-full"
                style:width="{Math.max(stat.meter.fill * 100, 2)}%"
                style:background-color={color ?? "var(--muted-foreground)"}
              ></span>
              {#if stat.meter.marker != null}
                <span
                  class="absolute -top-0.5 -bottom-0.5 w-px bg-foreground"
                  style:left="{stat.meter.marker * 100}%"
                ></span>
              {/if}
            {/if}
          </dd>
          <dd class="m-0 truncate text-insights-chrome tabular-nums text-muted-foreground">
            {stat.detail ?? " "}
          </dd>
        </div>
      {/each}
    </dl>
  {/if}

  {#if showResult}
    {#key traceId}
      <TurnResult
        {verification}
        {change}
        {isLive}
        projectRoot={root.projectRoot}
        {onOpenSpan}
        {loadRepoFiles}
      />
    {/key}
  {/if}

  <div class="flex flex-col gap-4 @4xl:flex-row @4xl:items-start">
    <div class="flex min-w-0 flex-1 flex-col gap-4">
      <TurnFindings {findings} {onOpenSpan} />

      <section
        class="rounded-xl bg-card shadow-[shadow:var(--insights-card-shadow)]"
        aria-label="Trace"
      >
        <header
          class="flex h-10 items-center gap-3 px-5 shadow-[inset_0_-0.5px_0_var(--hairline)]"
        >
          <h2 class="m-0 shrink-0 text-insights-summary font-medium">Trace</h2>
          {#if view.slowest[0]}
            <span class="truncate text-insights-chrome text-muted-foreground"
              >{view.slowest[0].label} is the largest span at {formatDuration(
                view.slowest[0].durationMs,
              )}</span
            >
          {/if}
          <span class="flex-1"></span>
          {#if activeCoverage && coverage.length > 1}
            <CoverageReadingMenu
              readings={coverage}
              active={activeCoverage}
              onSelect={(id) => (coverageReadingId = id)}
            />
          {/if}
          {#if offersInternals}
            <label class="flex shrink-0 cursor-pointer items-center gap-1.5 text-insights-chrome text-muted-foreground">
              <Switch
                checked={showInternals}
                onCheckedChange={(next) => insightsStore.setShowSolusInternals(next)}
                aria-label="Show Solus internals"
              />
              Solus internals
            </label>
          {/if}
          <span class="shrink-0 text-insights-chrome tabular-nums text-muted-foreground"
            >{formatDuration(view.totalMs)} · {view.spanCount} spans · {view.toolCallCount} tool
            calls</span
          >
        </header>
        {#if activeCoverage}
          <div class="px-5 pt-3.5 pb-3 shadow-[inset_0_-0.5px_0_var(--hairline)]">
            <TraceCoverage trace={view} reading={activeCoverage} />
          </div>
        {/if}
        <div class="px-5 pt-3 pb-4">
          {#key `${traceId}:${landingSpanId ?? ""}`}
            <TraceWaterfall trace={view} selectedSpanId={landingSpanId} {showInternals} previewRows={8} />
          {/key}
        </div>
      </section>

      <TurnTranscript panes={transcript} />
    </div>

    <aside class="flex w-full shrink-0 flex-col gap-4 @4xl:w-[19.25rem]">
      {#if session && sessionView}
        <SessionSummary
          {session}
          view={sessionView}
          {sessionName}
          {taskTitle}
          currentTraceId={traceId}
          {onOpenTurn}
          onOpenTask={onOpenSessionTask}
        />
      {/if}
      <TurnToolTotals totals={view.toolTotals} />
      <TurnAttributes groups={attributeGroups} {onOpenTask} />
    </aside>
  </div>
</div>
