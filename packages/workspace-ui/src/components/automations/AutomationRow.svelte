<script lang="ts">
  import {
    Play as PlayIcon,
    Pause as PauseIcon,
    Square as StopIcon,
    Trash2 as TrashIcon,
    Pen as PencilSimpleIcon,
    Star as StarIcon,
    Clock as ClockIcon,
    CopyPlus as CloneIcon,
    LoaderCircle as CircleNotchIcon,
  } from "@lucide/svelte";
  import type { Automation, AutomationRunPoint } from "@solus/contracts/types";
  import { compactRelativeTime } from "../ui/list-page";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import { groupKeyFor } from "../../contexts";
  import { NOT_YOURS_REASON } from "../../contexts/sharing/resource-roles";
  import AutomationRunChart from "./AutomationRunChart.svelte";
  import { triggerSummary } from "./lib/automation-format";

  interface Props {
    automation: Automation;
    projectLabel: string;
    projectPath: string;
    serverId?: string | null;
    canEdit: boolean;
    canRun: boolean;
    canClone: boolean;
    recentRuns: readonly AutomationRunPoint[];
    now: number;
    selected?: boolean;
    onOpen: (a: Automation) => void;
    onToggleEnabled: (a: Automation, e: Event) => void;
    onRunNow: (a: Automation, e: Event) => void;
    onCancelRun: (a: Automation, e: Event) => void;
    onToggleFavorite: (a: Automation, e: Event) => void;
    onClone: (a: Automation, e: Event) => void;
    onDelete: (a: Automation, e: Event) => void;
    onContextMenu?: (event: MouseEvent, automation: Automation) => void;
  }
  let {
    automation: a,
    projectLabel,
    projectPath,
    serverId,
    canEdit,
    canRun,
    canClone,
    recentRuns,
    now,
    selected = false,
    onOpen,
    onToggleEnabled,
    onRunNow,
    onCancelRun,
    onToggleFavorite,
    onClone,
    onDelete,
    onContextMenu,
  }: Props = $props();

  const tone = $derived(
    a.lastRunStatus === "running"
      ? "running"
      : a.lastRunStatus === "failed" && !a.archivedAt
        ? "failed"
        : !a.enabled
          ? "paused"
          : a.trigger.type === "manual"
            ? "manual"
            : !a.nextRunAt && "endsAt" in a.trigger && a.trigger.endsAt
              ? "ended"
              : "scheduled",
  );
  const tile = $derived(
    {
      running: "bg-[color-mix(in_oklch,var(--running)_14%,transparent)] text-[var(--running)]",
      failed: "bg-[color-mix(in_oklch,var(--failure)_13%,transparent)] text-[color-mix(in_oklch,var(--failure)_70%,var(--foreground))]",
      scheduled: "bg-[color-mix(in_oklch,var(--running)_14%,transparent)] text-[var(--running)]",
      manual: "bg-[var(--wash-3)] text-muted-foreground",
      paused: "bg-[var(--wash-3)] text-muted-foreground",
      ended: "bg-[var(--wash-3)] text-muted-foreground",
    }[tone],
  );
  const schedule = $derived(triggerSummary(a.trigger));
  const toneLabel = $derived(
    tone === "running"
      ? "Running"
      : tone === "failed"
        ? "Last run failed"
        : tone === "paused"
          ? a.archivedAt ? "Archived" : "Paused"
          : tone === "ended"
            ? "Schedule ended"
            : "Active",
  );
  const age = $derived(compactRelativeTime(a.lastRunAt, now));
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="group relative flex h-11 w-full items-center rounded-lg pr-2 pl-2.5 transition-shadow duration-150 {selected
    ? 'bg-[var(--wash-2)] shadow-[0_0_0_.5px_color-mix(in_oklch,var(--foreground)_11%,transparent)]'
    : 'hover:bg-[var(--wash-1)]'} {a.enabled ? '' : 'opacity-70'}"
  data-selected={selected}
  oncontextmenu={(event) => onContextMenu?.(event, a)}
>
  <button
    type="button"
    class="grid h-full min-w-0 flex-1 overflow-hidden cursor-pointer grid-cols-[20px_minmax(140px,1fr)_minmax(120px,14rem)_4.5rem_11rem_2.5rem] items-center gap-x-[11px] border-0 bg-transparent p-0 text-left focus-visible:outline-none @max-[44rem]:grid-cols-[20px_minmax(100px,1fr)_128px_2.5rem]"
    onclick={() => onOpen(a)}
  >
    <span
      class="flex size-5 shrink-0 items-center justify-center rounded-full shadow-[inset_0_0_0_.5px_color-mix(in_oklch,var(--foreground)_8%,transparent)] {tile}"
      title="{schedule} — {toneLabel}"
    >
      {#if tone === "running"}
        <CircleNotchIcon size={14} class="animate-spin [animation-duration:0.9s]" />
      {:else if a.trigger.type === "manual"}
        <PlayIcon size={14} weight="fill" />
      {:else}
        <ClockIcon size={14} />
      {/if}
    </span>

    <span
      class="min-w-0 truncate text-workspace-chrome font-normal"
      title={a.name}
    >
      {a.name}
    </span>

    <span
      class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground transition-opacity duration-150 @max-[44rem]:group-hover:opacity-0 @max-[44rem]:group-focus-within:opacity-0 @max-[44rem]:pointer-coarse:opacity-0"
      title="Project: {projectLabel}"
    >
      <ProjectFavicon projectKey={groupKeyFor(serverId ?? "", projectPath)} class="size-3 shrink-0" />
      <span class="truncate">{projectLabel}</span>
    </span>

    <span class="flex min-w-0 items-center @max-[44rem]:hidden">
      <AutomationRunChart runs={recentRuns} variant="compact" />
    </span>

    <span
      class="truncate text-right text-xs whitespace-nowrap text-muted-foreground opacity-85 transition-opacity duration-150 group-hover:opacity-0 group-focus-within:opacity-0 pointer-coarse:opacity-0 @max-[44rem]:hidden"
    >
      {schedule}
    </span>
    <span
      class="text-right text-xs tabular-nums text-muted-foreground opacity-70 transition-opacity duration-150 group-hover:opacity-0 group-focus-within:opacity-0 pointer-coarse:opacity-0"
      title={age === "now" ? "Last run just now" : age ? `Last run ${age} ago` : undefined}
    >
      {age}
    </span>
  </button>

  <div
    class="pointer-events-none absolute right-2 flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100"
  >
    <button
      type="button"
      class="grid size-6 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors duration-150 hover:bg-[var(--wash-3)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40 {a.favorite ? 'text-[var(--warning)]' : ''}"
      onclick={(e) => onToggleFavorite(a, e)}
      disabled={!canEdit}
      aria-label={a.favorite ? "Unstar" : "Star"}
      aria-pressed={a.favorite}
      title={canEdit ? (a.favorite ? "Unstar" : "Star") : NOT_YOURS_REASON}
    >
      <StarIcon size={14} weight={a.favorite ? "fill" : "regular"} />
    </button>
    <button
      type="button"
      class="grid size-6 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors duration-150 hover:bg-[var(--wash-3)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      onclick={(e) => onRunNow(a, e)}
      disabled={!a.enabled || a.lastRunStatus === "running" || !canRun}
      aria-label="Run now"
      title={canRun ? "Run now" : NOT_YOURS_REASON}
    >
      <PlayIcon size={14} weight="fill" />
    </button>
    <button
      type="button"
      class="grid size-6 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors duration-150 hover:bg-[var(--wash-3)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      onclick={(e) => {
        e.stopPropagation();
        onOpen(a);
      }}
      aria-label="Edit"
      title="Edit"
    >
      <PencilSimpleIcon size={14} />
    </button>
    <button
      type="button"
      class="grid size-6 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors duration-150 hover:bg-[var(--wash-3)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      onclick={(e) => onClone(a, e)}
      disabled={!canClone}
      aria-label="Clone"
      title={canClone ? "Clone" : "You can't make automations on this host"}
    >
      <CloneIcon size={14} />
    </button>
    {#if a.lastRunStatus === "running"}
      <button
        type="button"
        class="grid size-6 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors duration-150 hover:bg-[var(--wash-3)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40 text-[var(--failure)] hover:text-[var(--failure)]"
        onclick={(e) => onCancelRun(a, e)}
        disabled={!canRun}
        aria-label="Stop run"
        title={canRun ? "Stop this run" : NOT_YOURS_REASON}
      >
        <StopIcon size={14} weight="fill" />
      </button>
    {:else if a.enabled}
      <button
        type="button"
        class="grid size-6 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors duration-150 hover:bg-[var(--wash-3)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
        onclick={(e) => onToggleEnabled(a, e)}
        disabled={!canEdit}
        aria-label="Pause automation"
        title={canEdit ? "Pause — stop running on schedule" : NOT_YOURS_REASON}
      >
        <PauseIcon size={14} weight="fill" />
      </button>
    {:else}
      <button
        type="button"
        class="grid size-6 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors duration-150 hover:bg-[var(--wash-3)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40 text-[var(--running)] hover:text-[var(--running)]"
        onclick={(e) => onToggleEnabled(a, e)}
        disabled={!canEdit}
        aria-label="Resume automation"
        title={canEdit ? "Resume — run on schedule again" : NOT_YOURS_REASON}
      >
        <PlayIcon size={14} weight="fill" />
      </button>
    {/if}
    <button
      type="button"
      class="grid size-6 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors duration-150 hover:bg-[var(--wash-3)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40 hover:bg-[color-mix(in_oklch,var(--failure)_13%,transparent)] hover:text-[var(--failure)]"
      onclick={(e) => onDelete(a, e)}
      disabled={!canEdit}
      aria-label="Delete"
      title={canEdit ? "Delete" : NOT_YOURS_REASON}
    >
      <TrashIcon size={14} />
    </button>
  </div>
</div>
