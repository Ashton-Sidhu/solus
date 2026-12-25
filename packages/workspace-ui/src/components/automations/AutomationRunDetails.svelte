<script lang="ts">
  import { untrack } from "svelte";
  import { ArrowUpRight, CalendarClock, ChevronRight } from "@lucide/svelte";
  import type { Automation, AutomationRun } from "@solus/contracts/types";
  import { automationNextRun } from "@solus/client-core/automation-list";
  import { getClientShellContext, getWorkspaceContext } from "../../contexts";
  import { thoughtPreview } from "../../lib/thought-preview";
  import { Button } from "../ui/button";
  import AutomationRunOutput from "./AutomationRunOutput.svelte";
  import { RUN_STATUS_META, absoluteTime, runDuration, runHealth, triggerSummary } from "./lib/automation-format";

  let { automation, runId, fallback, now }: {
    automation: Automation;
    runId?: string;
    fallback?: string | null;
    now: number;
  } = $props();

  const store = getWorkspaceContext().automationsStore;
  const shell = getClientShellContext();
  const automationId = $derived(automation.id);
  const host = $derived(store.hostFor(automationId));
  const runs = $derived(store.runs.get(automation.id) ?? []);
  const run = $derived(runs.find(item => item.id === runId));
  const earlier = $derived(run ? runs.slice(runs.indexOf(run) + 1) : []);
  const bars = $derived(runHealth(earlier.slice(0, 12), now).bars);
  const next = $derived(automationNextRun(automation, now));
  let loading = $state(false);
  let failed = $state(false);
  let attempt = $state(0);
  let historyOpen = $state(false);
  let selectedRun = $state<string | null>(null);

  $effect(() => {
    const id = automationId;
    if (!runId || !host) return;
    void attempt;
    let active = true;
    loading = true;
    failed = false;
    untrack(() => store.loadRuns(id)).catch(() => {
      if (active) failed = true;
    }).finally(() => {
      if (active) loading = false;
    });
    return () => { active = false; };
  });

  function openSession(sessionId: string | null | undefined) {
    if (sessionId && host) shell.openResource({ kind: "session", sessionId, serverId: host });
  }
</script>

{#snippet output(item: AutomationRun | undefined, summary?: string | null)}
  {@const message = item?.error || item?.output || summary}
  {#if message}
    {#if item?.error}
      <p class="m-0 max-h-[32rem] overflow-auto text-workspace-chrome wrap-anywhere whitespace-pre-line text-destructive">{message}</p>
    {:else}
      <AutomationRunOutput text={message} serverId={host} cwd={item?.worktreePath ?? item?.targetCwd ?? automation.action.cwd} />
    {/if}
  {:else if item}
    <p class="m-0 text-chrome-dense text-muted-foreground">{item.queued ? "Waiting for delivery" : item.status === "running" ? "Run in progress" : "No output recorded."}</p>
  {/if}
{/snippet}

{@render output(run, fallback)}
{#if failed}
  <div class="flex items-center gap-2" role="alert">Couldn’t load runs.<Button variant="outline" size="sm" onclick={() => attempt++}>Retry</Button></div>
{:else if !run && runId}
  <span class="text-chrome-dense text-muted-foreground" role="status">{loading ? "Loading run…" : "Run details are no longer available."}</span>
{/if}
<div class="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-4 text-chrome-dense text-muted-foreground">
  <CalendarClock size={15} />
  {triggerSummary(automation.trigger)}
  {#if next !== "—"}<span title={automation.nextRunAt ? new Date(automation.nextRunAt).toLocaleString() : undefined}>· {automation.enabled && automation.nextRunAt && !automation.archivedAt ? "Next " : ""}{next}</span>{/if}
  {#if run && runDuration(run)}<span>· Ran for {runDuration(run)}</span>{/if}
</div>
{#if earlier.length}
  <div class="flex flex-col">
    <button type="button" class="flex w-fit cursor-pointer items-center gap-1.5 py-1 text-chrome-dense text-muted-foreground hover:text-foreground" aria-expanded={historyOpen} onclick={() => historyOpen = !historyOpen}>
      <ChevronRight size={14} class={historyOpen ? "rotate-90" : ""} /> Earlier runs ({earlier.length})
      {#if bars.length > 1}
        <span aria-hidden="true" class="ml-1 flex h-4 items-end gap-0.5">
          {#each bars as bar (bar.id)}
            <span class="w-1 rounded-[1px] {bar.tone === 'error' ? 'bg-destructive' : bar.tone === 'success' ? 'bg-(--solus-status-complete)' : 'bg-muted-foreground'}"
              style:height={bar.heightPct + "%"} title={bar.startedLabel + " · " + bar.statusLabel + " · " + bar.durationLabel}></span>
          {/each}
        </span>
      {/if}
    </button>
    {#if historyOpen}
      {#each earlier as item (item.id)}
        {@const expanded = selectedRun === item.id}
        <div class="min-w-0 border-t border-border/70 py-2">
          <button type="button" aria-expanded={expanded} class="flex w-full cursor-pointer flex-wrap items-center gap-2 py-1 text-left text-chrome-dense" onclick={() => selectedRun = expanded ? null : item.id}>
            <ChevronRight size={14} class={expanded ? "rotate-90" : ""} />
            {absoluteTime(item.startedAt, now)}
            <span class={item.status === "failed" ? "text-destructive" : "text-muted-foreground"}>{RUN_STATUS_META[item.status].label}</span>
            <span class="ml-auto text-muted-foreground">{runDuration(item)}</span>
          </button>
          {#if expanded}
            <div class="flex flex-col items-start gap-2 pt-2 pl-5 [&>*]:max-w-full">
              {@render output(item)}
              {#if item.sessionId}<Button variant="outline" size="sm" onclick={() => openSession(item.sessionId)}><ArrowUpRight />Open session</Button>{/if}
            </div>
          {:else if item.error || item.output}
            <p class="m-0 truncate pl-5 text-chrome-dense text-muted-foreground">{item.error || thoughtPreview(item.output?.slice(0, 240))}</p>
          {/if}
        </div>
      {/each}
    {/if}
  </div>
{/if}
