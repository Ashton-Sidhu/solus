<script lang="ts">
  import { ArrowUpRight, CircleCheck, CircleDashed, CircleStop, CircleX, Clock, Ellipsis, Pause, Pencil, Play, Square } from "@lucide/svelte";
  import type { Automation, AutomationRunPoint } from "@solus/contracts/types";
  import { automationNextRun, automationRunState } from "@solus/client-core/automation-list";
  import type { ListSelection } from "../ui/list-page";
  import { Button } from "../ui/button";
  import TimelineRow from "../ui/timeline/TimelineRow.svelte";
  import { timelineTime } from "../ui/timeline/timeline-date";
  import { getClientShellContext, getWorkspaceContext } from "../../contexts";
  import { runDuration, RUN_STATUS_META, triggerSummary } from "./lib/automation-format";
  import AutomationRunDetails from "./AutomationRunDetails.svelte";

  let {
    automation: a, project, hostId, canEdit, canDrive, recentRuns, now,
    selection, selected, expanded, onOpen, onContextMenu, onEdit, onRun, onCancel, onEnable,
  }: {
    automation: Automation;
    project: string;
    hostId: string;
    canEdit: boolean;
    canDrive: boolean;
    recentRuns: readonly AutomationRunPoint[];
    now: number;
    selection: ListSelection;
    selected: boolean;
    expanded: boolean;
    onOpen: (a: Automation) => void;
    onEdit: (a: Automation) => void;
    onRun: (a: Automation) => Promise<void>;
    onCancel: (a: Automation) => Promise<void>;
    onEnable: (a: Automation) => Promise<void>;
    onContextMenu: (event: MouseEvent, automation: Automation) => void;
  } = $props();

  const shell = getClientShellContext();
  const store = getWorkspaceContext().automationsStore;
  const status = $derived(automationRunState(a));
  const latest = $derived(recentRuns.find(point => point.id === a.lastRunId));
  const sessionId = $derived(store.runs.get(a.id)?.find(run => run.id === a.lastRunId)?.sessionId);
  const state = $derived(status === "queued" ? "Queued" : status ? RUN_STATUS_META[status].label : "No runs yet");
  const next = $derived(automationNextRun(a, now));
  const meta = $derived([a.favorite && "Starred", a.archivedAt ? "Archived" : !a.enabled && "Paused", state, project, latest && runDuration(latest)].filter(Boolean).join(" · "));
  const summary = $derived(status === "failed" ? a.lastRunError : status === "succeeded" ? a.lastRunSummary : null);
  const preview = $derived(summary || [triggerSummary(a.trigger), next !== "—" && next].filter(Boolean).join(" · "));
  let busy = $state(false);
  let error = $state("");

  async function perform(action: (automation: Automation) => Promise<void>) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await action(a);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  function openSession() {
    if (sessionId) shell.openResource({ kind: "session", serverId: hostId, sessionId });
  }
</script>

<TimelineRow
  id={a.id} automation={a.id} title={a.name} {meta} {preview} {expanded} highlighted={selected}
  time={a.lastRunAt ? timelineTime(Date.parse(a.lastRunAt), now) : "—"}
  timestamp={a.lastRunAt ? new Date(a.lastRunAt).toLocaleString() : undefined}
  selection={canEdit ? selection : undefined}
  oncontextmenu={(event) => onContextMenu(event, a)}
  onToggle={() => onOpen(a)}
>
  {#snippet glyph()}
    {#if status === "running" || status === "queued"}<Clock size={18} class="text-(--running)" />
    {:else if !a.enabled || a.archivedAt}<Pause size={16} class="text-muted-foreground" />
    {:else if status === "failed"}<CircleX size={18} class="text-destructive" />
    {:else if status === "succeeded"}<CircleCheck size={18} class="text-(--solus-status-complete)" />
    {:else if status}<CircleStop size={18} class="text-muted-foreground" />
    {:else}<CircleDashed size={18} class="text-muted-foreground" />{/if}
  {/snippet}
  {#snippet trailing()}
    <Button variant="ghost" size="icon-sm" aria-label={"Actions for " + a.name} class="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100" onclick={(event) => onContextMenu(event, a)}><Ellipsis /></Button>
  {/snippet}
  {#if error}<p role="alert" class="m-0 text-chrome-dense text-destructive">{error}</p>{/if}
  <div class="flex flex-wrap items-center gap-2">
    {#if canDrive && a.lastRunStatus === "running"}
      <Button size="sm" variant="outline" disabled={busy} onclick={() => perform(onCancel)}><Square />Stop run</Button>
    {:else if canDrive && a.enabled && !a.archivedAt}
      <Button size="sm" disabled={busy} onclick={() => perform(onRun)}><Play />{!status ? "Run now" : status === "failed" ? "Retry" : "Run again"}</Button>
    {/if}
    {#if canEdit && !a.archivedAt}
      <Button variant="outline" size="sm" disabled={busy} onclick={() => perform(onEnable)}>
        {#if a.enabled}<Pause />Pause{:else}<Play />Resume{/if}
      </Button>
    {/if}
    <Button variant="ghost" size="sm" onclick={() => onEdit(a)}><Pencil />{canEdit ? "Edit" : "View setup"}</Button>
    {#if sessionId}<Button variant="outline" size="sm" onclick={openSession}><ArrowUpRight />Open session</Button>{/if}
  </div>
  <AutomationRunDetails automation={a} runId={a.lastRunId} fallback={summary} {now} />
</TimelineRow>
