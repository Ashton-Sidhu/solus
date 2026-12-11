<script lang="ts">
  import { ArrowUpRight as OpenIcon, Bell as UnmuteIcon, BellOff as MuteIcon, Check as DoneIcon, Circle as UnreadIcon, CircleCheck as ReadIcon, Inbox as InboxIcon } from "@lucide/svelte";
  import type { HubEvents, HubSourceState } from "@solus/client-core/notifications/hub-client";
  import type { HubRow } from "@solus/client-core/notifications/merge";
  import { sourceStatusNote } from "@solus/client-core/notifications/presentation";
  import type { NotificationAction } from "@solus/client-core/notifications/subjects/subject-module";
  import { comboHint } from "../../lib/keybindings/manifest";
  import AppTile from "../app/AppTile.svelte";
  import { Button } from "../ui/button";
  import { SubPageCrumbLine } from "../ui/list-page";
  import NotificationActions from "./NotificationActions.svelte";
  import NotificationEvents from "./NotificationEvents.svelte";
  import { notificationAppTile } from "./lib/notification-app-tile";
  import { subjectLabel } from "./lib/notification-list";

  interface Props {
    row: HubRow;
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
    onPrevious: (() => void) | null;
    onNext: (() => void) | null;
    onClose: () => void;
    onOpen: () => void;
    onStartAction: (action: NotificationAction) => void;
    onSendAction: (action: NotificationAction, text: string) => void;
    onCancelAction: () => void;
    onSetRead: (read: boolean) => void;
    onSetDone: (done: boolean) => void;
    onToggleMute: () => void;
    onRetryEvents: () => void;
  }
  let {
    row, source, history, now, canChange, isMuted, disabledReason, actions, runningId, composingId, failure, canRun,
    onPrevious, onNext, onClose, onOpen, onStartAction, onSendAction, onCancelAction, onSetRead, onSetDone, onToggleMute, onRetryEvents,
  }: Props = $props();

  const notification = $derived(row.notification);
  const label = $derived(subjectLabel(notification));
  const appTile = $derived(notificationAppTile(notification.head.subject, source?.source.serverId));
  const isUnread = $derived(notification.readAt === null);
  const hasPrimaryAction = $derived(actions.some((action) => action.primary));
  const isDone = $derived(notification.doneAt !== null);
  const statusNote = $derived(source && source.status !== "loading" ? sourceStatusNote(source) : null);
</script>

<div class="@container flex h-full min-h-0 min-w-0 flex-1 flex-col" role="dialog" aria-label="Notification">
  <SubPageCrumbLine
    page="notifications"
    onOpenPage={onClose}
    leaf={label}
    stepper={{ onPrevious, onNext, itemLabel: "notification" }}
    {onClose}
    divided={false}
  />
  <div class="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
    <div class="mx-auto flex w-full max-w-[44rem] flex-col gap-8 px-12 pt-8 pb-14 @max-[40rem]:px-6 @max-[30rem]:px-4">
      <header class="flex flex-col gap-3">
        <div class="flex min-w-0 flex-col gap-1">
          <h1 class="m-0 text-[length:calc(var(--text-workspace-chrome)+6px)] leading-7 font-semibold tracking-[-0.01em] text-pretty break-words text-foreground">{notification.title}</h1>
          <p class="m-0 flex min-w-0 items-center gap-1.5 text-chrome-dense text-muted-foreground">
            {#if appTile}<AppTile {...appTile} size="xs" />{/if}
            <span class="min-w-0 truncate">{label}{source ? ` · ${source.source.label}` : ""}{notification.ask ? " · Needs you" : ""}</span>
          </p>
        </div>
        {#if statusNote}<p class="m-0 text-chrome-dense text-muted-foreground" role="status">{statusNote}</p>{/if}
        {#if actions.length > 0 || failure}
          <NotificationActions {actions} {runningId} {composingId} {failure} {canRun} {disabledReason} onStart={onStartAction} onSend={onSendAction} onCancel={onCancelAction} />
        {/if}
        <div class="flex flex-wrap items-center gap-2">
          <Button variant={hasPrimaryAction ? "outline" : "default"} size="sm" title="Open ({comboHint('notifications.open')})" onclick={onOpen}>
            <OpenIcon aria-hidden="true" />Open
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!canChange}
            title={canChange ? `${isDone ? "Return to Inbox" : "Done"} (${comboHint("notifications.done")})` : disabledReason}
            onclick={() => onSetDone(!isDone)}
          >
            {#if isDone}<InboxIcon aria-hidden="true" />Return to Inbox{:else}<DoneIcon aria-hidden="true" />Done{/if}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!canChange}
            title={canChange ? `${isUnread ? "Mark as read" : "Mark as unread"} (${comboHint("notifications.unread")})` : disabledReason}
            onclick={() => onSetRead(isUnread)}
          >
            {#if isUnread}<ReadIcon aria-hidden="true" />Mark as read{:else}<UnreadIcon aria-hidden="true" />Mark as unread{/if}
          </Button>
          <Button
            variant="outline"
            size="sm"
            title="{isMuted ? 'Alert me about this again' : 'No more alerts about this'} ({comboHint('notifications.mute')})"
            onclick={onToggleMute}
          >
            {#if isMuted}<UnmuteIcon aria-hidden="true" />Unmute{:else}<MuteIcon aria-hidden="true" />Mute{/if}
          </Button>
        </div>
      </header>
      <NotificationEvents {history} eventCount={notification.eventCount} {now} onRetry={onRetryEvents} />
    </div>
  </div>
</div>
