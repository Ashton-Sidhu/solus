<script lang="ts">
  import { cutText } from "@solus/contracts/text-cut";
  import { getTranscriptDisclosure } from "./lib/transcript-disclosure.svelte";
  import { openToolLines, toolGroupKey } from "./lib/open-tool-lines";
  import { Brain as BrainIcon, CircleAlert as WarningCircleIcon } from "@lucide/svelte";
  import { toolRowsCopyText } from "./lib/tool-row-copy";
  import { toolProgressView } from "@solus/contracts/tool-progress";
  import { getMarkdownImageContext } from "./lib/markdown-image";
  import { toolGroupViewedImages, toolRowImages } from "./lib/turn-images";
  import { hostPathBaseName } from "@solus/contracts/host-path";
  import { nearViewport } from "../../lib/near-viewport";
  import { toasts } from "../../lib/toasts";
  import { toolCallCode } from "@solus/client-core/tool-call-code";
  import CodeBlock from "../ui/CodeBlock.svelte";
  import CopyButton from "../ui/CopyButton.svelte";
  import ActivityRow from "./ActivityRow.svelte";
  import MarkdownImage from "./MarkdownImage.svelte";
  import ToolAudioPlayer from "./ToolAudioPlayer.svelte";
  import ToolOutputStrip from "./ToolOutputStrip.svelte";
  import { EMPTY_TOOL_STRIP, hasToolStrip, openLineAudio, openLineLeftOut, toolStrip } from "@solus/client-core/tool-outputs";
  import { focusToolLine } from "./lib/tool-output-strip";
  import ToolInputStatus from "./ToolInputStatus.svelte";
  import ThoughtStep from "./ThoughtStep.svelte";
  import type { ToolHistoryStore } from "../../contexts/workspace/tool-history.store";
  import { KIND_ICONS } from "./lib/activity-icons";
  import { agentActivityKind } from "@solus/contracts/agent-activity";
  import {
    activityDurationMs,
    activityKinds,
    activitySummary,
    failedToolLabel,
    formatActivityDuration,
    getToolDescription,
    getToolDescriptionFromParsed,
    liveActivityLabel,
    liveToolStep,
    parseToolInput,
    toolActivityTarget,
    toolEndMs,
    type BackgroundWait,
    type ParsedToolInput,
  } from "./lib/activity-summary";
  import { clickEndsTextSelection } from "./lib/text-selection";
  import { latestThoughtPreview } from "../../lib/thought-preview";
  import { conversationIsVisible } from "./lib/conversation-visibility";
  import { liveActivityClock } from "../../lib/shared-clock";
  import type { Message, TurnStartKind } from "@solus/contracts/types";

  interface Props {
    history?: ToolHistoryStore;
    tools: Message[];
    steps?: Message[];
    skipMotion?: boolean;
    working?: boolean;
    activityLabel?: string;
    turnStart?: TurnStartKind | null;
    backgroundWait?: BackgroundWait | null;
  }
  let {
    history,
    tools,
    steps,
    skipMotion = false,
    working = false,
    activityLabel,
    turnStart = null,
    backgroundWait = null,
  }: Props = $props();

  const disclosure = getTranscriptDisclosure();
  const imageContext = getMarkdownImageContext();
  const viewedImages = $derived(imageContext?.serverId() ? toolGroupViewedImages(tools, imageContext.cwd()) : []);
  let viewedImagesAreNear = $state(false);
  const view = $derived(disclosure.forKey(toolGroupKey(tools[0]?.id)));
  const openLines = $derived(openToolLines(disclosure, toolGroupKey(tools[0]?.id)));

  const runningTool = $derived(tools.find((t) => t.toolStatus === "running"));
  const failedTool = $derived.by(() => {
    const last = tools[tools.length - 1];
    if (!last) return undefined;
    return last.toolStatus === "error" ? last : undefined;
  });

  const parseCache = new WeakMap<Message, { input: string; parsed: ParsedToolInput | null }>();

  function parsedInput(tool: Message): ParsedToolInput | null {
    if (!tool.toolInput || tool.toolStatus === "running") return null;
    const cached = parseCache.get(tool);
    if (cached?.input === tool.toolInput) return cached.parsed;
    const parsed = parseToolInput(tool.toolInput);
    parseCache.set(tool, { input: tool.toolInput, parsed });
    return parsed;
  }

  const rowSteps = $derived(steps ?? tools);

  const kinds = $derived(activityKinds(tools));
  const summary = $derived(activitySummary(tools));

  const isLive = $derived(!!runningTool || (working && !failedTool));
  let now = $state(Date.now());
  const onScreen = conversationIsVisible();
  $effect(() => {
    if (!isLive || !onScreen()) return;
    return liveActivityClock.subscribe((value) => {
      now = value;
    });
  });

  const durationMs = $derived(activityDurationMs(tools, isLive ? now : null));
  const duration = $derived(durationMs === null ? "" : formatActivityDuration(durationMs));

  const runningStep = $derived(
    runningTool ? liveToolStep(runningTool.toolName || "Tool", runningTool.toolInput) : null,
  );
  const progress = $derived(runningTool ? toolProgressView(runningTool.toolProgress) : null);
  const namedTool = $derived(runningTool ?? failedTool);
  const showsBackgroundWait = $derived(
    working && !namedTool && backgroundWait !== null,
  );
  const namedTarget = $derived.by(() => {
    if (showsBackgroundWait) return backgroundWait?.command ?? "";
    if (!namedTool) return "";
    return toolActivityTarget(namedTool.toolName || "Tool", namedTool.toolInput);
  });
  const thought = $derived(
    working && !view.expanded ? latestThoughtPreview(rowSteps) : "",
  );
  const doneCount = $derived(tools.filter((t) => t.toolStatus !== "running").length);

  const failureLine = $derived.by(() => {
    if (!failedTool) return "";
    const text = (failedTool.errorHead || "").trim();
    const first = text.split("\n").map((line) => line.trim()).find(Boolean);
    return first ? (first.length > 240 ? `${cutText(first, 237)}…` : first) : "";
  });

  function describe(tool: Message, parsed: ParsedToolInput | null): string {
    const toolName = tool.toolName || "Tool";
    return parsed
      ? getToolDescriptionFromParsed(toolName, parsed, { truncate: false })
      : getToolDescription(toolName, tool.toolInput, { truncate: false });
  }

  function toggleExpanded(): void {
    view.expanded = !view.expanded;
    if (view.expanded) void history?.load(tools);
  }

  function copyFailed(error: Error): void {
    toasts.error("Could not copy tool row", {
      description: error.message,
    });
  }

  const outputs = $derived(view.expanded ? EMPTY_TOOL_STRIP : toolStrip(tools));

  function openToolOutput(toolId: string, chip: HTMLElement): void {
    view.expanded = true;
    openLines.add(toolId);
    void history?.load(tools);
    void focusToolLine(chip, toolId);
  }

  function toggleToolExpanded(toolId: string): void {
    if (!openLines.delete(toolId)) openLines.add(toolId);
  }
</script>

{#snippet targetText()}{namedTarget}{/snippet}
{#snippet progressText()}{progress?.message}{/snippet}
{#snippet outputStrip()}<ToolOutputStrip strip={outputs} onOpen={openToolOutput} />{/snippet}



<div class="activity-host {skipMotion ? '' : 'animate-msg-in-side'}">
  {#if thought}
    <button type="button" aria-expanded="false" onclick={toggleExpanded}
      class="flex w-full items-start gap-2.5 rounded-sm border-0 bg-transparent p-0 pt-1.75 pb-1.5 text-left text-activity-label text-muted-foreground cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--solus-accent-border-medium)">
      <span class="inline-flex h-lh min-w-5.5 shrink-0 items-center"><BrainIcon class="size-(--text-activity-label)" /></span>
      <span class="line-clamp-4 min-w-0">{thought}</span>
    </button>
  {/if}
  <ActivityRow
    expanded={view.expanded}
    nested={!working && !runningTool}
    onToggle={toggleExpanded}
    strip={hasToolStrip(outputs) ? outputStrip : undefined}
    target={!isLive && namedTarget
      ? targetText
      : progress?.message
        ? progressText
        : undefined}
    proseTarget={true}
    glyphClass={failedTool && !runningTool ? "is-destructive" : ""}
    testid={runningTool
      ? "activity-running"
      : failedTool
        ? "activity-failed"
        : "activity-summary"}
  >
    {#snippet glyph()}
      {#if runningTool || (working && !failedTool)}
        <span class="activity-spinner" aria-hidden="true"></span>
      {:else if failedTool}
        <WarningCircleIcon size={13} />
      {:else}
        {#each kinds as kind (kind)}
          {@const Glyph = KIND_ICONS[kind]}
          <Glyph size={11} />
        {/each}
      {/if}
    {/snippet}

    {#snippet label()}
      {#if runningStep}
        <span class="activity-shimmer">{runningStep.label}{runningStep.target ? ` ${runningStep.target}` : ""}</span>
      {:else if working && !failedTool}
        <span class="activity-shimmer">
          {backgroundWait?.label ??
            liveActivityLabel(activityLabel, 0, true, turnStart)}{namedTarget ? ` ${namedTarget}` : ""}
        </span>
      {:else if failedTool}
        <span class="tool-named">{failedToolLabel(failedTool.toolName || "Tool")}</span>
      {:else}
        {#each summary as segment, i (i)}
          {#if segment.strong}<span class="tool-named">{segment.text}</span
            >{:else}{segment.text}{/if}
        {/each}
      {/if}
    {/snippet}

    {#snippet rail()}
      {#if runningTool && tools.length > 1}
        <span>{doneCount}/{tools.length}</span>
      {/if}
      {#if progress?.fraction != null}
        <span
          class="relative inline-block h-1 w-10 shrink-0 overflow-hidden rounded-full bg-foreground/15"
          role="progressbar"
          aria-label="Tool progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress.percent}
          data-testid="tool-progress-bar"
        >
          <span
            class="absolute inset-0 origin-left rounded-full bg-foreground/80 transition-transform duration-300 ease-out motion-reduce:transition-none"
            style:transform={`scaleX(${progress.fraction})`}
          ></span>
        </span>
        <span class="tabular-nums">{progress.percent}%</span>
      {/if}
      <span class="activity-rail-time">{duration}</span>
    {/snippet}

    {#snippet detail()}
      {#if history}<ToolInputStatus {tools} {history} />{/if}
      {#if failureLine}
        <div class="tool-stderr font-mono">{failureLine}</div>
      {/if}
      {#each rowSteps as step (step.id)}
        {#if step.thoughts?.length}
          <ThoughtStep messageId={step.id} thoughts={step.thoughts} />
        {/if}
        {#if step.role === "tool"}
          {@const parsed = parsedInput(step)}
          {@const endMs = toolEndMs(step)}
          {@const Glyph = KIND_ICONS[agentActivityKind(step.toolName)]}
          {@const failed = step.toolStatus === "error"}
          {@const open = openLines.has(step.id)}
          {@const code = open && step.toolStatus !== "running" && !step.historyToolInput
            ? toolCallCode(step.toolName || "Tool", step.toolInput)
            : null}
          {@const wraps = open && !code}
          <div class:tool-step--expanded={wraps} class="tool-step group/tool" data-slot="tool-call">
            <span class:tool-step-glyph--failed={failed} class="tool-step-glyph">
              {#if failed}
                <WarningCircleIcon size={13} />
              {:else}
                <Glyph size={11} />
              {/if}
            </span>
            <button
              type="button"
              class:is-expanded={wraps}
              class="tool-step-text text-tool-step font-mono"
              aria-expanded={open}
              data-tool-call-id={step.id}
              onclick={(e) => {
                // An expanded row wraps its full command or path, which is the
                // text worth copying. Releasing that drag must not collapse it.
                if (clickEndsTextSelection(e.currentTarget)) return;
                toggleToolExpanded(step.id);
              }}
            >
              {describe(step, parsed)}
            </button>
            <span class="flex-1"></span>
            <span class="pointer-events-none inline-flex h-4.5 shrink-0 items-center opacity-0 group-hover/tool:pointer-events-auto group-hover/tool:opacity-100 group-focus-within/tool:pointer-events-auto group-focus-within/tool:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100">
              <CopyButton
                getText={() => toolRowsCopyText([step], history)}
                title="Copy tool call"
                iconOnly
                refocusInput={false}
                onError={copyFailed}
              />
            </span>
            {#if endMs !== undefined}
              <span class="tool-step-duration text-tool-step font-mono shrink-0">
                {formatActivityDuration(endMs - step.timestamp)}
              </span>
            {/if}
          </div>
          {#if code}
            <div class="ps-8 [&_pre]:max-h-80 [&_pre]:overflow-y-auto [&_pre]:whitespace-pre-wrap [&_pre]:wrap-anywhere" data-slot="tool-call-code">
              <CodeBlock text={code.code} lang={code.language} />
            </div>
          {/if}
          {#if open && imageContext?.serverId()}
            {@const images = toolRowImages(step)}
            {#if images.length > 0}
              <div class="flex flex-wrap gap-2 pb-1 ps-8 [&>button>img]:max-h-40">
                {#each images as image (image.href)}
                  <MarkdownImage href={image.href} text={image.label} expandable />
                {/each}
              </div>
            {/if}
            {@const audio = openLineAudio(step)}
            {#if audio.length > 0}
              <div class="flex flex-col gap-2 pb-1 ps-8">
                {#each audio as clip (clip.audio.assetId)}
                  <ToolAudioPlayer audio={clip.audio} label={clip.label} />
                {/each}
              </div>
            {/if}
          {/if}
          {#if open}
            {@const leftOut = openLineLeftOut(step)}
            {#if leftOut.length > 0}
              <ul class="m-0 list-none space-y-0.5 pb-1 ps-8 text-transcript-meta text-muted-foreground" aria-label="Left out of this result">
                {#each leftOut as note, index (index)}
                  <li class="break-words">Left out: {note}</li>
                {/each}
              </ul>
            {/if}
          {/if}
        {/if}
      {/each}
    {/snippet}
  </ActivityRow>
  {#if viewedImages.length > 0}
    <div
      class="mt-1 flex min-h-px flex-wrap gap-2 ps-8 [&>button>img]:max-h-24"
      data-slot="viewed-workspace-images"
      use:nearViewport={() => (viewedImagesAreNear = true)}
    >
      {#if viewedImagesAreNear}
        {#each viewedImages as path (path)}
          <MarkdownImage hostPath={path} text={hostPathBaseName(path)} expandable />
        {/each}
      {/if}
    </div>
  {/if}
</div>

<style>
  .tool-named {
    color: var(--solus-text-primary);
  }

  .tool-stderr {
    padding: 0.125rem 0 0.3125rem;
    font-size: var(--text-transcript-meta);
    line-height: 1.65;
    color: var(--muted-foreground);
    white-space: pre-wrap;
  }

  .tool-step {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    padding: 0.25rem 0;
  }

  .tool-step--expanded {
    align-items: flex-start;
  }

  .tool-step-glyph {
    display: inline-flex;
    width: 1.375rem;
    height: 1.125rem;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    color: var(--muted-foreground);
    opacity: 0.5;
  }

  .tool-step-glyph :global(svg) {
    width: var(--text-tool-step);
    height: var(--text-tool-step);
  }

  .tool-step-glyph--failed {
    color: var(--destructive);
    opacity: 1;
  }

  .tool-step-text {
    min-width: 0;
    overflow: hidden;
    border: 0;
    background: transparent;
    padding: 0;
    color: inherit;
    white-space: nowrap;
    text-align: left;
    text-overflow: ellipsis;
    opacity: 0.8;
    cursor: pointer;
  }

  .tool-step-text.is-expanded {
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .tool-step-text:focus-visible {
    border-radius: 0.25rem;
    outline: 0.125rem solid var(--solus-accent-border-medium);
    outline-offset: 0.125rem;
  }

  .tool-step-duration {
    color: var(--muted-foreground);
    opacity: 0.55;
  }
</style>
