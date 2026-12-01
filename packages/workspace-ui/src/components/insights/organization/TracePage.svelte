<script lang="ts">
  import { Button } from "../../ui/button";
  import { toasts } from "../../../lib/toasts";
  import { formatCost, formatDuration, formatTokens } from "../lib/format";
  import { defaultSpanId, hostLabel, memberLabel, modelLabel, startedLabel } from "../lib/organization-insights";
  import { buildTraceView } from "../lib/waterfall";
  import type { TurnTraceRead } from "../organization-insights.store.svelte";
  import MemberAvatar from "./MemberAvatar.svelte";
  import SpanDetail from "./SpanDetail.svelte";
  import SpanLanes from "./SpanLanes.svelte";

  /**
   * One turn of the organization as its own page: who ran it where, its spans on
   * one axis, and the selected span's detail beside them. The route names the
   * turn by its host and trace, so a link opens it directly.
   */
  interface Props {
    organizationName: string;
    traceId: string;
    read: TurnTraceRead | undefined;
    now: number;
    onInsights: () => void;
    onOrganization: () => void;
    onTranscript: () => void;
  }

  let { organizationName, traceId, read, now, onInsights, onOrganization, onTranscript }: Props = $props();

  const turn = $derived(read?.status === "ready" ? read.value.turn : null);
  const view = $derived(read?.status === "ready" ? buildTraceView(read.value.trace) : null);
  /** The reader's pick; until then, the slowest step. */
  let pickedSpanId = $state<string | null>(null);
  const selectedSpanId = $derived(pickedSpanId ?? (view ? defaultSpanId(view) : null));
  const selectedRow = $derived(view?.rows.find((row) => row.spanId === selectedSpanId) ?? null);

  async function copyTraceId(): Promise<void> {
    try {
      await navigator.clipboard.writeText(traceId);
      toasts.success("Copied the trace ID");
    } catch {
      toasts.error("Could not copy the trace ID");
    }
  }
</script>

<nav class="flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground" aria-label="Breadcrumbs">
  <button type="button" class="shrink-0 cursor-pointer rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" onclick={onInsights}>Insights</button>
  <span aria-hidden="true">/</span>
  <button type="button" class="min-w-0 cursor-pointer truncate rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" onclick={onOrganization}>{organizationName}</button>
  <span aria-hidden="true">/</span>
  <span class="shrink-0 text-(--solus-text-secondary)" aria-current="page">{turn ? `Turn at ${startedLabel(turn.startedAt, now)}` : "Turn"}</span>
</nav>

<div class="flex items-end justify-between gap-6 pt-1.5 @max-[40rem]:flex-col @max-[40rem]:items-start">
  <h1 class="line-clamp-2 min-w-0 text-[28px] leading-8.5 font-semibold tracking-[-0.02em] text-foreground">{turn?.prompt || "Turn"}</h1>
  <div class="flex shrink-0 gap-2">
    <Button variant="outline" class="font-normal" onclick={() => void copyTraceId()}>Copy trace ID</Button>
    <Button variant="outline" onclick={onTranscript}>Transcript</Button>
  </div>
</div>

{#if turn}
  <dl class="flex flex-wrap gap-x-10 gap-y-3 border-b border-(--hairline-strong) py-5">
    <div class="flex flex-col gap-1">
      <dt class="text-[12px] leading-4 text-muted-foreground">Member</dt>
      <dd class="flex items-center gap-1.5 text-[14px] leading-4.5 text-foreground"><MemberAvatar userId={turn.userId} label={memberLabel(turn)} small />{memberLabel(turn)}</dd>
    </div>
    <div class="flex flex-col gap-1">
      <dt class="text-[12px] leading-4 text-muted-foreground">Host</dt>
      <dd class="text-[14px] leading-4.5 text-foreground">{hostLabel(turn)}</dd>
    </div>
    <div class="flex flex-col gap-1">
      <dt class="text-[12px] leading-4 text-muted-foreground">Model</dt>
      <dd class="text-[14px] leading-4.5 text-foreground">{modelLabel(turn)}</dd>
    </div>
    <div class="flex flex-col gap-1">
      <dt class="text-[12px] leading-4 text-muted-foreground">Duration</dt>
      <dd class="font-mono text-[14px] leading-4.5 text-foreground">{formatDuration(turn.durationMs)}</dd>
    </div>
    <div class="flex flex-col gap-1">
      <dt class="text-[12px] leading-4 text-muted-foreground">Cost</dt>
      <dd class="font-mono text-[14px] leading-4.5 text-foreground">{formatCost(turn.costUsd)}</dd>
    </div>
    <div class="flex flex-col gap-1">
      <dt class="text-[12px] leading-4 text-muted-foreground">Tokens</dt>
      <dd class="font-mono text-[14px] leading-4.5 text-foreground">{formatTokens(turn.inputTokens)} in · {formatTokens(turn.outputTokens)} out</dd>
    </div>
  </dl>
{/if}

{#if !read || read.status === "loading"}
  <p class="py-10 text-center text-[13px] text-muted-foreground">Reading the turn…</p>
{:else if read.status === "failed"}
  <p class="py-10 text-center text-[13px] text-muted-foreground" role="alert">{read.message}</p>
{:else if !view}
  <p class="py-10 text-center text-[13px] text-muted-foreground">This turn’s spans are no longer stored.</p>
{:else}
  <div class="flex gap-8 pt-6 @max-[56rem]:flex-col">
    <div class="min-w-0 flex-1">
      <SpanLanes {view} {selectedSpanId} onSelect={(spanId) => (pickedSpanId = spanId)} />
    </div>
    {#if selectedRow}
      <div class="w-85 shrink-0 border-l border-(--hairline-strong) pl-6 @max-[56rem]:w-full @max-[56rem]:border-t @max-[56rem]:border-l-0 @max-[56rem]:pt-6 @max-[56rem]:pl-0">
        <SpanDetail row={selectedRow} />
      </div>
    {/if}
  </div>
{/if}
