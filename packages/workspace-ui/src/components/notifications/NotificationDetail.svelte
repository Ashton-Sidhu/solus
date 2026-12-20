<script lang="ts">
  import { untrack } from "svelte";
  import {
    ArrowRight, ArrowUpRight, Bell, BellOff, BookOpen, Check, CheckCheck, Ellipsis,
    ExternalLink, GitMerge, GitPullRequestArrow, Inbox, Mail, MailOpen, Pause, Play, RotateCw,
  } from "@lucide/svelte";
  import { getWorkspaceContext } from "../../contexts";
  import type { PullRequest } from "../../contexts/prs/pull-request.svelte";
  import PullRequestSummary from "./PullRequestSummary.svelte";
  import AutomationRunDetails from "../automations/AutomationRunDetails.svelte";
  import AutomationRunOutput from "../automations/AutomationRunOutput.svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import type { HubEvents, HubSourceState } from "@solus/client-core/notifications/hub-client";
  import type { HubRow } from "@solus/client-core/notifications/merge";
  import { shownEvent, sourceStatusNote } from "@solus/client-core/notifications/presentation";
  import type { NotificationAction } from "@solus/client-core/notifications/subjects/subject-module";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { Button } from "../ui/button";
  import NotificationActions from "./NotificationActions.svelte";
  import NotificationEvents from "./NotificationEvents.svelte";

  interface Props {
    row: HubRow;
    pr: PullRequest | null;
    source: HubSourceState | undefined;
    history: HubEvents | undefined;
    now: number;
    canChange: boolean;
    isMuted: boolean;
    actions: NotificationAction[];
    runningId: string | null;
    composingId: string | null;
    failure: string | null;
    canRun: boolean;
    disabledReason: string;
    onOpen: (tab?: "diff") => void;
    onStartAction: (action: NotificationAction) => void;
    onSendAction: (action: NotificationAction, text: string) => void;
    onCancelAction: () => void;
    onSetRead: (read: boolean) => void;
    onSetDone: (done: boolean) => void;
    onToggleMute: () => void;
    onRetryEvents: () => void;
  }
  let {
    row, pr, source, history, now, canChange, isMuted, disabledReason, actions, runningId, composingId, failure, canRun,
    onOpen, onStartAction, onSendAction, onCancelAction, onSetRead, onSetDone, onToggleMute, onRetryEvents,
  }: Props = $props();

  const notification = $derived(row.notification);
  const session = getWorkspaceContext();
  const event = $derived(shownEvent(notification));
  const subject = $derived(event.subject.kind === "automation" ? event.subject : null);
  const automation = $derived(subject && source
    ? session.automationsStore.itemsForHost(source.source.serverId).find(item => item.id === subject?.automationId)
    : undefined);
  const isUnread = $derived(notification.readAt === null);
  const isDone = $derived(notification.doneAt !== null);
  const statusNote = $derived(source && source.status !== "loading" ? sourceStatusNote(source) : null);
  const isPullRequest = $derived(event.subject.kind === "pull-request");
  const inline = $derived(!isPullRequest && !subject && actions.length > 0);
  const retry = $derived(event.facts.kind === "automation.finished" && event.facts.status === "failed"
    ? actions.find(action => action.id === "run-again") : undefined);
  const extra = $derived(inline ? [] : actions.filter(action => action !== retry));
  const showOpen = $derived(isPullRequest || inline || (retry && subject?.sessionId));
  const showAutomation = $derived(automation && (subject?.sessionId || retry));
  let showingEvents = $state(false);
  $effect(() => {
    if (showingEvents && notification.head.id) untrack(onRetryEvents);
  });

  function viewAutomation() {
    if (!subject || !automation) return;
    session.openRoute({ name: "automations", params: { automationId: subject.automationId } });
  }
</script>

<div class="flex min-w-0 flex-col {subject ? 'gap-4 pt-2 pb-1' : isPullRequest ? 'gap-3' : 'max-w-[51rem] gap-3'}">
  {#if subject && automation}
    <AutomationRunDetails {automation} runId={subject.runId} fallback={event.text} {now} />
  {:else if subject && event.text}
    <AutomationRunOutput text={event.text} serverId={source?.source.serverId} />
  {:else if event.text}
    <p class="m-0 text-workspace-chrome leading-relaxed break-words whitespace-pre-line select-text {event.facts.kind === 'mention' ? 'border-l-2 border-border pl-3' : ''}">{event.text}</p>
  {:else if subject}
    <span class="text-muted-foreground" role="status">{source && session.automationsStore.isLoadingHost(source.source.serverId) ? "Loading run…" : "No run output available."}</span>
  {/if}
  {#if !subject && notification.eventCount > 1}
    <details class="text-chrome-dense" bind:open={showingEvents}>
      <summary class="cursor-pointer text-muted-foreground">Activity ({notification.eventCount})</summary>
      <NotificationEvents {history} eventCount={notification.eventCount} {now} onRetry={onRetryEvents} />
    </details>
  {/if}
  {#if failure && !inline}<p class="m-0 text-chrome-dense break-words text-destructive" role="alert">{failure}</p>{/if}
  {#if statusNote}<p class="m-0 text-chrome-dense text-muted-foreground" role="status">{statusNote}</p>{/if}
  <div class={isPullRequest
    ? "flex min-h-20 items-center gap-x-6 gap-y-3 rounded-xl border border-(--hairline-strong) bg-(--solus-sidebar-bg) px-4 py-3.5 @max-[42rem]/entry:flex-col @max-[42rem]/entry:items-stretch @max-[36rem]/entry:px-3"
    : "flex items-start gap-2"}>
    {#if isPullRequest}
      <PullRequestSummary {event} {pr} />
    {:else if inline}
      <div class="min-w-0 flex-1">
        <NotificationActions {actions} {runningId} {composingId} {failure} {canRun} {disabledReason} onStart={onStartAction} onSend={onSendAction} onCancel={onCancelAction} />
      </div>
    {:else if retry}
      {@const action = retry}
      <Button variant="outline" size="sm" disabled={!canRun} onclick={() => onStartAction(action)}><RotateCw />{runningId === action.id ? "Retrying…" : "Retry run"}</Button>
    {:else if subject && !subject.sessionId && automation}
      <Button variant="outline" size="sm" onclick={viewAutomation}><ArrowUpRight />View automation</Button>
    {:else if !subject || subject.sessionId}
      <Button variant="outline" size="sm" title={comboHint("notifications.open")} onclick={() => onOpen()}>
        <ArrowUpRight />{subject ? "Open session" : "Open"}
      </Button>
    {/if}
    <div class="flex shrink-0 items-center gap-1.5">
      {#if isPullRequest}
        <Button variant="outline" aria-label="Review changes" class="text-chrome-dense" title={comboHint("notifications.primary-action")} onclick={() => onOpen("diff")}>
          <span class="@max-[17rem]/entry:hidden">Review changes</span><span class="@min-[17rem]/entry:hidden">Review</span><ArrowRight class="size-3.5 @max-[17rem]/entry:hidden" />
        </Button>
      {/if}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size={isPullRequest ? "icon" : "icon-sm"} aria-label="More notification actions"><Ellipsis /></Button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" sideOffset={6} class="w-[min(14rem,calc(100vw-2rem))]">
          {#if showOpen}
            <DropdownMenu.Item onSelect={() => onOpen()}>
              <ExternalLink />{isPullRequest ? "Open pull request" : subject ? "Open session" : "Open"}
            </DropdownMenu.Item>
          {/if}
          {#if showAutomation}
            <DropdownMenu.Item onSelect={viewAutomation}><ArrowUpRight />View automation</DropdownMenu.Item>
          {/if}
          {#each extra as action (action.id)}
            <DropdownMenu.Item disabled={!canRun} onSelect={() => onStartAction(action)}>
              {#if action.id === "generate-guide"}<BookOpen />
              {:else if action.id === "merge"}<GitMerge />
              {:else if action.id === "approve"}<CheckCheck />
              {:else if action.id === "update-branch"}<GitPullRequestArrow />
              {:else if action.id === "toggle" && automation?.enabled}<Pause />
              {:else if action.id === "toggle"}<Play />
              {:else}<RotateCw />{/if}
              {action.label}
            </DropdownMenu.Item>
          {/each}
          {#if showOpen || showAutomation || extra.length}<DropdownMenu.Separator />{/if}
          <DropdownMenu.Item disabled={!canChange} onSelect={() => onSetDone(!isDone)}>
            {#if isDone}<Inbox />Return to Inbox{:else}<Check />Done{/if}
          </DropdownMenu.Item>
          <DropdownMenu.Item disabled={!canChange} onSelect={() => onSetRead(isUnread)}>
            {#if isUnread}<MailOpen />Mark as read{:else}<Mail />Mark as unread{/if}
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={onToggleMute}>
            {#if isMuted}<Bell />Unmute{:else}<BellOff />Mute{/if}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  </div>
</div>
