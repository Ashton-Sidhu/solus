<script lang="ts">
  import { AlarmClock as SnoozedIcon, CircleCheck as DoneIcon } from "@lucide/svelte";
  import { getWorkspaceContext } from "../../contexts";
  import { getSessionSidebarStore } from "../../contexts/workspace/session-sidebar.store.svelte";
  import { messageTimestampClock } from "../../lib/shared-clock";
  import { tabSessionLifecycleActions } from "../session/lib/session-actions";
  import { sessionLifecycleLabel } from "../session/lib/session-lifecycle";

  /**
   * "Snoozed until Dec 4, 9:00 AM · Wake now" or "Done 3m ago · Reopen" at the
   * tail of the transcript, after T3 Code's thread status line. It is the way
   * back for a snoozed or done session from its own conversation, so the
   * sidebar row's Wake and Reopen can be hidden (`sidebarRowActions`).
   */
  let { tabId }: { tabId: string } = $props();

  const session = getWorkspaceContext();
  const sidebar = getSessionSidebarStore();
  // A completed shared session leaves the list, but its open tab can reopen it.
  const row = $derived(sidebar.rowForTab(tabId) ?? sidebar.allRows.find((candidate) => candidate.tabIds.includes(tabId)) ?? null);
  const actions = $derived(row && row.lifecycle !== "active" ? tabSessionLifecycleActions(session, sidebar, tabId) : null);
  const action = $derived(
    row?.lifecycle === "snoozed" && actions?.onWake
      ? { label: "Wake now", run: actions.onWake }
      : row?.lifecycle === "completed" && actions?.onToggleDone
        ? { label: "Reopen", run: actions.onToggleDone }
        : null,
  );

  // "Done 3m ago" moves on the minute while the line shows.
  let now = $state(Date.now());
  $effect(() => {
    if (!action) return;
    return messageTimestampClock.subscribe((value) => {
      now = value;
    });
  });
  const label = $derived(row && action ? sessionLifecycleLabel(row, now) : null);
</script>

{#if row && action && label}
  <div class="flex min-w-0 items-center gap-1.5 pt-2 pb-1 text-transcript-meta text-(--solus-text-tertiary)" data-testid="session-lifecycle-line">
    {#if row.lifecycle === "snoozed"}
      <SnoozedIcon class="size-3.5 shrink-0" aria-hidden="true" />
    {:else}
      <DoneIcon class="size-3.5 shrink-0" aria-hidden="true" />
    {/if}
    <span class="min-w-0 truncate">{label}</span>
    <span aria-hidden="true">·</span>
    <button
      type="button"
      class="shrink-0 cursor-pointer rounded-sm font-medium text-(--solus-text-secondary) underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      onclick={action.run}
    >
      {action.label}
    </button>
  </div>
{/if}
