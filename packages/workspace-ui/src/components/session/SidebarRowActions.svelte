<script lang="ts">
  import {
    AlarmClock as AlarmIcon,
    Check as CheckIcon,
    CircleStop as StopIcon,
    Columns2 as BesideIcon,
    Ellipsis as MoreIcon,
    GitFork as ForkIcon,
    Mail as UnreadIcon,
    Moon as MoonIcon,
    Pencil as RenameIcon,
    Pin as PinIcon,
    Sun as SunIcon,
    Undo2 as ReopenIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import type { Snippet } from "svelte";
  import type { SidebarRowActionId } from "./lib/sidebar-row-hover";
  import type { SidebarRowCommandId } from "./lib/sidebar-row-commands";

  interface Props {
    actions: readonly SidebarRowActionId[];
    woke?: boolean;
    onPin: () => void;
    onSnooze: (anchor: HTMLElement) => void;
    onWake: () => void;
    onComplete: () => void;
    onArchive: () => void;
    onRename: () => void;
    onMore: (event: MouseEvent) => void;
    onCommand: (id: SidebarRowCommandId) => void;
  }

  let { actions, woke = false, onPin, onSnooze, onWake, onComplete, onArchive, onRename, onMore, onCommand }: Props = $props();

  function run(event: MouseEvent, id: SidebarRowActionId) {
    event.stopPropagation();
    switch (id) {
      case "pin": return onPin();
      case "snooze": return event.currentTarget instanceof HTMLElement ? onSnooze(event.currentTarget) : undefined;
      case "wake": return onWake();
      case "complete":
      case "reopen": return onComplete();
      case "archive": return onArchive();
      case "rename": return onRename();
      case "more": return onMore(event);
      default: return onCommand(id);
    }
  }

  const LABELS = {
    pin: "Pin session",
    snooze: "Snooze session",
    wake: "Wake session now",
    complete: "Mark session done",
    reopen: "Reopen session",
    archive: "Archive session",
    rename: "Rename session",
    markUnread: "Mark session unread",
    stop: "Stop the run",
    openBeside: "Open beside",
    fork: "Fork session",
    more: "More actions",
  } satisfies Record<SidebarRowActionId, string>;
</script>

{#snippet button(id: SidebarRowActionId, icon: Snippet)}
  {@const label = woke && id === "snooze" ? "Snooze or dismiss reminder" : LABELS[id]}
  <button
    type="button"
    class="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-[color,background] duration-[120ms] hover:bg-[color-mix(in_oklch,var(--foreground)_7%,transparent)] hover:text-foreground {id === 'snooze' ? '@max-[15rem]:hidden' : ''}"
    title={label}
    aria-label={label}
    onclick={(event) => run(event, id)}
  >
    {@render icon()}
  </button>
{/snippet}

{#each actions as id (id)}
  {#if id === "pin"}
    {#snippet icon()}<PinIcon size={14} class="-rotate-35" />{/snippet}
    {@render button(id, icon)}
  {:else if id === "snooze"}
    {#snippet icon()}
      {#if woke}<AlarmIcon size={14} class="text-(--solus-status-unread)" />{:else}<MoonIcon size={14} />{/if}
    {/snippet}
    {@render button(id, icon)}
  {:else if id === "wake"}
    {#snippet icon()}<SunIcon size={14} />{/snippet}
    {@render button(id, icon)}
  {:else if id === "complete"}
    {#snippet icon()}<CheckIcon size={14} strokeWidth={2.5} />{/snippet}
    {@render button(id, icon)}
  {:else if id === "reopen"}
    {#snippet icon()}<ReopenIcon size={14} strokeWidth={2.5} />{/snippet}
    {@render button(id, icon)}
  {:else if id === "archive"}
    {#snippet icon()}<XIcon size={14} strokeWidth={2.5} />{/snippet}
    {@render button(id, icon)}
  {:else if id === "rename"}
    {#snippet icon()}<RenameIcon size={13} />{/snippet}
    {@render button(id, icon)}
  {:else if id === "markUnread"}
    {#snippet icon()}<UnreadIcon size={14} />{/snippet}
    {@render button(id, icon)}
  {:else if id === "stop"}
    {#snippet icon()}<StopIcon size={14} />{/snippet}
    {@render button(id, icon)}
  {:else if id === "openBeside"}
    {#snippet icon()}<BesideIcon size={14} />{/snippet}
    {@render button(id, icon)}
  {:else if id === "fork"}
    {#snippet icon()}<ForkIcon size={14} />{/snippet}
    {@render button(id, icon)}
  {:else if id === "more"}
    {#snippet icon()}<MoreIcon size={14} />{/snippet}
    {@render button(id, icon)}
  {/if}
{/each}
