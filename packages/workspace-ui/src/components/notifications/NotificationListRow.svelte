<script lang="ts">
  import { ArrowUpRight as OpenIcon, BellOff as MutedIcon, Circle as UnreadIcon, CircleCheck as ReadIcon, Check as DoneIcon, Inbox as InboxIcon, LoaderCircle as RunningIcon } from "@lucide/svelte";
  import { ListSelectCheckbox, type ListSelection } from "../ui/list-page";
  import { comboHint } from "../../lib/keybindings/manifest";
  import AppTile from "../app/AppTile.svelte";
  import { Button } from "../ui/button";
  import type { NotificationAppTile } from "./lib/notification-app-tile";
  import type { NotificationRowText } from "./lib/notification-list";

  interface Props {
    id: string;
    row: NotificationRowText;
    appTile: NotificationAppTile | null;
    selected: boolean;
    isMuted: boolean;
    selection: ListSelection;
    canChange: boolean;
    disabledReason: string;
    primaryLabel: string | null;
    isRunning: boolean;
    canRun: boolean;
    onSelect: () => void;
    onStartPrimary: () => void;
    onOpen: () => void;
    onSetRead: (read: boolean) => void;
    onSetDone: (done: boolean) => void;
  }
  let {
    id, row, appTile, selected, isMuted, selection, canChange, disabledReason, primaryLabel, isRunning, canRun,
    onSelect, onStartPrimary, onOpen, onSetRead, onSetDone,
  }: Props = $props();
</script>

{#snippet dot()}
  <span class="shrink-0 opacity-50" aria-hidden="true">·</span>
{/snippet}

{#snippet rowButton(label: string, Icon: typeof DoneIcon, isEnabled: boolean, run: () => void)}
  <button
    type="button"
    class="grid size-7 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-muted-foreground transition-[color,background-color] duration-150 hover:bg-[var(--wash-3)] hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-40 pointer-coarse:size-9"
    disabled={!isEnabled}
    title={isEnabled ? label : disabledReason}
    aria-label="{label}: {row.title}"
    onclick={run}
  >
    <Icon size={16} aria-hidden="true" />
  </button>
{/snippet}

<div class="group @container/notification-row relative flex h-[62px] w-full items-center overflow-hidden rounded-lg" data-testid="notification-row" data-selected={selected}>
  <ListSelectCheckbox {selection} {id} noun="notification" class="absolute left-2.5 z-10" />
  <button
    type="button"
    class="flex h-full w-full min-w-0 cursor-pointer items-center overflow-hidden border-0 pr-3 pl-9 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [-webkit-tap-highlight-color:transparent] {selected
      ? 'bg-[color-mix(in_oklch,var(--foreground)_7%,var(--background))]'
      : 'bg-background hover:bg-[color-mix(in_oklch,var(--foreground)_3%,var(--background))]'}"
    aria-current={selected ? "true" : undefined}
    onclick={onSelect}
    data-list-row
  >
    <span class="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
      <span class="flex min-w-0 items-center gap-2">
        {#if row.isUnread}
          <span class="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true"></span>
          <span class="sr-only">Unread</span>
        {/if}
        <span class="truncate text-sm {row.isUnread ? 'font-medium text-foreground' : 'text-[color-mix(in_oklch,var(--foreground)_80%,transparent)]'}" title={row.title}>{row.title}</span>
        {#if row.eventCount > 1}
          <span class="shrink-0 rounded-full bg-[var(--wash-3)] px-1.5 text-[11px] text-muted-foreground tabular-nums" title="{row.eventCount} events">{row.eventCount}</span>
        {/if}
        {#if isMuted}
          <span class="shrink-0 text-muted-foreground" title="Muted: no alerts">
            <MutedIcon size={14} aria-hidden="true" />
            <span class="sr-only">Muted</span>
          </span>
        {/if}
      </span>
      <span class="justify-self-end text-[11px] whitespace-nowrap text-muted-foreground tabular-nums transition-opacity duration-150 group-focus-within:opacity-0 group-hover:opacity-0 pointer-coarse:opacity-0">{row.age}</span>
      <span class="col-span-2 flex min-w-0 items-center gap-1.5 overflow-hidden text-xs whitespace-nowrap text-muted-foreground {primaryLabel
        ? 'group-focus-within:pr-24 group-hover:pr-24 @min-[26rem]/notification-row:group-focus-within:pr-54 @min-[26rem]/notification-row:group-hover:pr-54 pointer-coarse:pr-29 @min-[26rem]/notification-row:pointer-coarse:pr-59'
        : 'group-focus-within:pr-24 group-hover:pr-24 pointer-coarse:pr-29'}">
        {#if appTile}<AppTile {...appTile} size="xs" />{/if}
        <span class="max-w-60 shrink-0 truncate">{row.headline}</span>
        {#if row.actor}
          {@render dot()}
          <span class="max-w-40 shrink-0 truncate">{row.actor}</span>
        {/if}
        {#if row.text}
          {@render dot()}
          <span class="min-w-0 truncate" title={row.text}>{row.text}</span>
        {/if}
        <span class="hidden shrink-0 items-center gap-1.5 @min-[26rem]/notification-row:flex">
          {@render dot()}
          <span class="max-w-40 truncate">{row.source}</span>
        </span>
      </span>
    </span>
  </button>
  <span
    class="pointer-events-none absolute right-2 flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100"
  >
    {#if primaryLabel}
      <Button
        size="xs"
        class="mr-1 hidden max-w-28 min-w-0 overflow-hidden @min-[26rem]/notification-row:inline-flex pointer-coarse:h-9"
        disabled={!canRun}
        title={canRun ? `${primaryLabel} (${comboHint("notifications.primary-action")})` : disabledReason}
        aria-label="{primaryLabel}: {row.title}"
        onclick={onStartPrimary}
      >
        {#if isRunning}<RunningIcon class="animate-spin" aria-hidden="true" />{/if}
        <span class="truncate">{primaryLabel}</span>
      </Button>
    {/if}
    {@render rowButton("Open", OpenIcon, true, onOpen)}
    {@render rowButton(row.isUnread ? "Mark as read" : "Mark as unread", row.isUnread ? ReadIcon : UnreadIcon, canChange, () => onSetRead(row.isUnread))}
    {@render rowButton(row.isDone ? "Return to Inbox" : "Done", row.isDone ? InboxIcon : DoneIcon, canChange, () => onSetDone(!row.isDone))}
  </span>
</div>
