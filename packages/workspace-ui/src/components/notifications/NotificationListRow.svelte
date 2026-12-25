<script lang="ts">
  import { AtSign, BellOff, CircleCheck, CircleStop, CircleX, FileText, GitMerge, GitPullRequest, MessageSquare } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import { hubRowKey, type HubRow } from "@solus/client-core/notifications/merge";
  import { shownEvent } from "@solus/client-core/notifications/presentation";
  import type { ListSelection } from "../ui/list-page";
  import TimelineRow from "../ui/timeline/TimelineRow.svelte";
  import AppTile from "../app/AppTile.svelte";
  import type { NotificationAppTile } from "./lib/notification-app-tile";
  import { notificationRowText } from "./lib/notification-list";

  let { row, dateInsteadOfTime, expandedPreview, appTile, muted, highlighted, expanded, selection, onToggle, quickActions, children }: {
    row: HubRow;
    dateInsteadOfTime?: number;
    expandedPreview: string;
    appTile: NotificationAppTile | null;
    muted: boolean;
    highlighted: boolean;
    expanded: boolean;
    selection: ListSelection;
    onToggle: () => void;
    children: Snippet;
    quickActions: Snippet;
  } = $props();

  const event = $derived(shownEvent(row.notification));
  const label = $derived(notificationRowText(row, dateInsteadOfTime));
</script>

<TimelineRow id={hubRowKey(row)} {...label} {expandedPreview}
  {expanded} {highlighted} {selection} {onToggle} {children} trailing={expanded || selection.active ? undefined : quickActions}>
  {#snippet glyph()}
    {#if event.facts.kind === "automation.finished"}
      {#if event.facts.status === "failed"}<CircleX size={18} class="text-destructive" />
      {:else if event.facts.status === "succeeded"}<CircleCheck size={18} class="text-(--solus-status-complete)" />
      {:else}<CircleStop size={18} />{/if}
    {:else if muted}<BellOff size={17} />
    {:else if appTile}<AppTile {...appTile} size="xs" />
    {:else if event.facts.kind.includes("mention")}<AtSign size={18} class="text-(--solus-status-unread)" />
    {:else if event.facts.kind.includes("merged")}<GitMerge size={18} class="text-(--solus-status-complete)" />
    {:else if event.subject.kind === "pull-request"}<GitPullRequest size={18} />
    {:else if event.subject.kind === "work"}<FileText size={18} />
    {:else}<MessageSquare size={18} />{/if}
  {/snippet}
</TimelineRow>
