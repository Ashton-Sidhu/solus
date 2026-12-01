<script lang="ts">
  import { X as XIcon } from "@lucide/svelte";
  import { fade, fly } from "svelte/transition";
  import type { OrganizationInsightsTurn } from "@solus/contracts/organization-insights";
  import { Button } from "../../ui/button";
  import { formatCost, formatDuration, formatTokens } from "../lib/format";
  import {
    hostLabel,
    isFailedStatus,
    memberLabel,
    modelLabel,
    momentLabel,
    statusWord,
    timeBreakdown,
  } from "../lib/organization-insights";
  import { turnTranscript } from "../lib/turn-transcript";
  import { buildTraceView } from "../lib/waterfall";
  import type { TurnTraceRead } from "../organization-insights.store.svelte";
  import TurnTranscript from "../TurnTranscript.svelte";
  import MemberAvatar from "./MemberAvatar.svelte";
  import SpanLanes from "./SpanLanes.svelte";

  /**
   * One turn of the organization, over the list: what was asked, what came back
   * (an HTML page renders inline and offers Download, since no workspace is behind
   * it), and where the time went. The trace tab shows its spans; Open trace opens
   * the turn's own page.
   */
  interface Props {
    /** The row from the list, until the turn's own read answers. */
    row: OrganizationInsightsTurn | null;
    read: TurnTraceRead | undefined;
    tab: "transcript" | "trace";
    now: number;
    onTab: (tab: "transcript" | "trace") => void;
    onOpenTrace: () => void;
    onClose: () => void;
  }

  let { row, read, tab, now, onTab, onOpenTrace, onClose }: Props = $props();
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const turn = $derived((read?.status === "ready" ? read.value.turn : null) ?? row);
  const view = $derived(read?.status === "ready" ? buildTraceView(read.value.trace) : null);
  const panes = $derived(view ? turnTranscript(view.root) : []);
  const shares = $derived(view ? timeBreakdown(view) : []);
  const tokens = $derived(turn ? (turn.inputTokens ?? 0) + (turn.outputTokens ?? 0) : 0);
</script>

<!-- The scrim closes the sheet on a click; Escape closes it from the keyboard (the page's binding). -->
<button
  type="button"
  class="absolute inset-0 z-20 cursor-default bg-[color-mix(in_oklch,var(--foreground)_8%,transparent)]"
  aria-label="Close the turn"
  tabindex="-1"
  onclick={onClose}
  transition:fade={{ duration: reduceMotion ? 0 : 150 }}
></button>
<div
  class="absolute inset-y-0 right-0 z-30 flex w-[min(600px,100%)] flex-col border-l border-(--hairline-strong) bg-background shadow-[-12px_0_32px_color-mix(in_oklch,var(--foreground)_6%,transparent)]"
  role="dialog"
  aria-modal="true"
  aria-label={turn?.prompt || "Turn"}
  transition:fly={{ x: 24, duration: reduceMotion ? 0 : 200 }}
>
  <header class="flex flex-col gap-3 border-b border-(--hairline-strong) px-8 pt-7 pb-5 @max-[36rem]:px-5">
    <div class="flex items-center justify-between gap-3">
      {#if turn}
        <span class="flex min-w-0 items-center gap-2 text-[12px] leading-4 text-muted-foreground">
          <span class={["size-1.5 shrink-0 rounded-full", isFailedStatus(turn.status) ? "bg-(--failure)" : "bg-(--solus-status-live)"]}></span>
          <span class="truncate">{statusWord(turn.status)} · {momentLabel(turn.startedAt, now)}</span>
        </span>
      {:else}
        <span></span>
      {/if}
      <span class="flex shrink-0 items-center gap-2">
        <Button variant="outline" size="sm" class="text-[12px]" onclick={onOpenTrace}>Open trace</Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close" onclick={onClose}><XIcon class="size-4 text-muted-foreground" /></Button>
      </span>
    </div>
    <h2 class="line-clamp-3 text-[20px] leading-6.5 font-semibold tracking-[-0.01em] text-foreground">{turn?.prompt || "Turn"}</h2>
    {#if turn}
      <div class="flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] leading-4 text-(--solus-text-secondary)">
        <span class="flex items-center gap-1.5"><MemberAvatar userId={turn.userId} label={memberLabel(turn)} small />{memberLabel(turn)}</span>
        <span>{hostLabel(turn)}</span>
        <span>{modelLabel(turn)}</span>
        <span class="font-mono">{formatDuration(turn.durationMs)}</span>
        <span class="font-mono">{formatCost(turn.costUsd)}</span>
        {#if tokens > 0}<span class="font-mono">{formatTokens(tokens)} tokens</span>{/if}
      </div>
    {/if}
  </header>

  <div class="flex shrink-0 gap-5 border-b border-(--hairline-strong) px-8 @max-[36rem]:px-5" role="tablist">
    <button
      type="button"
      role="tab"
      aria-selected={tab === "transcript"}
      class={[
        "-mb-px cursor-pointer border-b-2 pt-3 pb-2.75 text-[13px] leading-4 outline-none focus-visible:text-foreground",
        tab === "transcript" ? "border-foreground font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
      ]}
      onclick={() => onTab("transcript")}>Transcript</button
    >
    <button
      type="button"
      role="tab"
      aria-selected={tab === "trace"}
      class={[
        "-mb-px cursor-pointer border-b-2 pt-3 pb-2.75 text-[13px] leading-4 outline-none focus-visible:text-foreground",
        tab === "trace" ? "border-foreground font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
      ]}
      onclick={() => onTab("trace")}
      >Trace {#if view}<span class="font-mono text-[11px] leading-3.5">{view.spanCount} spans</span>{/if}</button
    >
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto" data-sb>
    {#if !read || read.status === "loading"}
      <p class="px-8 py-10 text-center text-[13px] text-muted-foreground">Reading the turn…</p>
    {:else if read.status === "failed"}
      <p class="px-8 py-10 text-center text-[13px] text-muted-foreground" role="alert">{read.message}</p>
    {:else if !view}
      <p class="px-8 py-10 text-center text-[13px] text-muted-foreground">This turn’s spans are no longer stored.</p>
    {:else if tab === "transcript"}
      <section class="px-8 py-6 @max-[36rem]:px-5" aria-label="Transcript">
        <TurnTranscript {panes} />
      </section>
      {#if shares.length > 0}
        <section class="mx-8 flex flex-col gap-2 border-t border-(--hairline-strong) pt-4 pb-8 @max-[36rem]:mx-5" aria-label="Where the time went">
          <h3 class="text-[12px] leading-4 font-normal text-muted-foreground">Where the time went</h3>
          <div class="flex h-2.5 shrink-0 gap-0.5 overflow-hidden rounded-[3px]">
            {#each shares as share (share.label)}
              <span
                class={[
                  "min-w-px",
                  share.tone === "model" ? "bg-(--solus-text-secondary)" : share.tone === "tool" ? "bg-(--solus-accent)" : "bg-(--solus-surface-secondary)",
                ]}
                style:width="{share.share * 100}%"
              ></span>
            {/each}
          </div>
          <div class="flex flex-wrap gap-x-4 gap-y-1 text-[12px] leading-4 text-(--solus-text-secondary)">
            {#each shares as share (share.label)}
              <span class="flex items-center gap-1.5">
                <span
                  class={[
                    "size-2 shrink-0 rounded-[2px]",
                    share.tone === "model" ? "bg-(--solus-text-secondary)" : share.tone === "tool" ? "bg-(--solus-accent)" : "bg-(--solus-surface-secondary)",
                  ]}
                ></span>
                {share.label}
                {formatDuration(share.ms)}
              </span>
            {/each}
          </div>
        </section>
      {/if}
    {:else}
      <section class="px-8 py-6 @max-[36rem]:px-5" aria-label="Trace">
        <SpanLanes {view} />
      </section>
    {/if}
  </div>
</div>
