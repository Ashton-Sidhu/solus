<script lang="ts">
  import { CircleStop, Clock, Ellipsis, Pause, Star } from "@lucide/svelte";
  import type { Automation, AutomationRunPoint } from "@solus/contracts/types";
  import { automationNextRun, automationRunLabel, automationRunState } from "@solus/client-core/automation-list";
  import { compactRelativeTime, ListSelectCheckbox, type ListSelection } from "../ui/list-page";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import TaskStatusGlyph from "../session/TaskStatusGlyph.svelte";
  import SessionStatusGlyph from "../session/SessionStatusGlyph.svelte";
  import { groupKeyFor } from "../../contexts";
  import { runHealth, triggerSummary } from "./lib/automation-format";

  let {
    automation: a, project, projectPath, hostId, canEdit, recentRuns, now,
    selection, selected, showFailure, onOpen, onContextMenu,
  }: {
    automation: Automation;
    project: string;
    projectPath: string;
    hostId: string;
    canEdit: boolean;
    recentRuns: readonly AutomationRunPoint[];
    now: number;
    selection: ListSelection;
    selected: boolean;
    showFailure: boolean;
    onOpen: (a: Automation) => void;
    onContextMenu: (event: MouseEvent, automation: Automation) => void;
  } = $props();

  const bars = $derived(runHealth(recentRuns.slice(0, 12)).bars);
  const schedule = $derived(triggerSummary(a.trigger));
  const status = $derived(automationRunState(a));
  const label = $derived(automationRunLabel(a));
  const checked = $derived(selection.has(a.id));
</script>

<li
  class="group flex items-center rounded-lg pl-1 pr-0.5 {showFailure ? 'h-[70px]' : 'h-11'} {checked || selected ? 'bg-[var(--wash-3)]' : 'hover:bg-[var(--wash-1)]'}"
>
  <span class="flex w-7 shrink-0 items-center">
    {#if canEdit}
      <ListSelectCheckbox {selection} id={a.id} noun={a.name} class="aria-pressed:bg-foreground aria-pressed:text-background" />
    {/if}
  </span>
  <button
    type="button"
    data-automation={a.id}
    class="grid h-full min-w-0 flex-1 cursor-pointer grid-cols-(--automation-columns) items-center rounded-md text-left text-workspace-chrome text-(--solus-text-secondary) focus-visible:outline-2 focus-visible:outline-muted-foreground"
    oncontextmenu={(event) => onContextMenu(event, a)}
    onclick={(event) => {
      if (canEdit && (event.shiftKey || selection.active)) selection.toggle(a.id, event);
      else onOpen(a);
    }}
  >
    <span class="min-w-0 pr-4">
      <span class="flex items-center gap-1.5">
        <span class="truncate font-medium text-foreground" title={a.name}>{a.name}</span>
        {#if a.favorite}<Star size={14} fill="currentColor" class="shrink-0 text-(--warning)" aria-label="Starred" />{/if}
        <span class="max-w-[35%] truncate text-chrome-dense text-muted-foreground @min-[44rem]:hidden">{project}</span>
      </span>
      {#if showFailure && a.lastRunError}
        <span class="mt-1 block truncate text-[13px]" title={a.lastRunError}>{a.lastRunError}</span>
      {/if}
    </span>
    <span class="flex min-w-0 items-center gap-2 pr-3 @max-[44rem]:hidden" title={project}>
      <ProjectFavicon projectKey={groupKeyFor(hostId, projectPath)} class="size-4.5 shrink-0 rounded" />
      <span class="truncate">{project}</span>
    </span>
    <span class="truncate pr-3 @max-[59rem]:hidden" title={schedule}>{schedule}</span>
    <span class="flex items-center gap-1 pr-2 @max-[50rem]:hidden" title={a.nextRunAt ? new Date(a.nextRunAt).toLocaleString() : undefined}>
      {#if !a.enabled && !a.archivedAt}<Pause size={12} />{/if}
      <span class="truncate">{automationNextRun(a, now)}</span>
    </span>
    <span class="flex h-4 w-[83px] items-end justify-end gap-0.5 @max-[28rem]:hidden">
      {#each bars as bar (bar.id)}
        <span
          class="w-[5px] rounded-[1px] {bar.tone === 'error' ? 'bg-destructive' : bar.tone === 'running' ? 'bg-[var(--running)]' : bar.tone === 'cancelled' ? 'bg-muted-foreground/40' : bar.latest ? 'bg-(--solus-status-complete)' : 'bg-(--solus-status-complete)/40'}"
          style:height={bar.heightPct + '%'}
          title={bar.startedLabel + ' · ' + bar.statusLabel + ' · ' + bar.durationLabel}
        ></span>
      {:else}
        <span class="w-full text-muted-foreground">—</span>
      {/each}
    </span>
    <span class="flex items-center gap-2 tabular-nums" title={label} aria-label={label}>
      {#if status === "queued"}
        <Clock size={16} />
      {:else if status === "running"}
        <SessionStatusGlyph attention="running" />
      {:else if status === "failed" || status === "succeeded"}
        <TaskStatusGlyph status={status === "failed" ? "error" : "finished"} {label} showsWord={false} />
      {:else if status}
        <CircleStop size={16} class="text-muted-foreground" />
      {/if}
      {compactRelativeTime(a.lastRunAt, now) || "—"}
    </span>
  </button>
  <button
    type="button"
    aria-label={"Actions for " + a.name}
    class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-[var(--wash-3)] pointer-coarse:opacity-100"
    onclick={(event) => onContextMenu(event, a)}
  >
    <Ellipsis size={16} />
  </button>
</li>
