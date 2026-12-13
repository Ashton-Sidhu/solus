<script lang="ts">
  import { X as XIcon } from "@lucide/svelte";
  import { getSessionSidebarStore, type SidebarSessionChild } from "../../contexts/workspace/session-sidebar.store.svelte";
  import { attentionLabel } from "../../lib/sessionUtils";
  import { shouldActivateRenameableRow } from "../../lib/rename-input";
  import { liveActivityClock } from "../../lib/shared-clock";
  import SessionNameInput from "./SessionNameInput.svelte";
  import TaskStatusGlyph from "./TaskStatusGlyph.svelte";
  import DotMatrix from "../ui/DotMatrix.svelte";
  import SessionRowHost from "./SessionRowHost.svelte";
  import SessionSidebarTooltip from "./SessionSidebarTooltip.svelte";
  import * as TooltipUI from "../ui/tooltip";
  import { mergeProps } from "bits-ui";
  import { closesRowTooltip } from "./lib/row-tooltip";
  import {
    resolveSidebarRowMark,
    shouldEmphasizeTitle,
    shouldRecedeRow,
    sidebarStatusFor,
  } from "./lib/sidebar-rows";

  interface Props {
    session: SidebarSessionChild;
    isCurrent: boolean;
    inRaisedCard: boolean;
    groupKey: string;
    projectLabel: string;
    isGuest: boolean;
    isTooltipQuiet: boolean;
    renaming: boolean;
    onSelect: () => void;
    onStartRename: () => void;
    onRename: (next: string) => void;
    onRenameCancel: () => void;
    onMore: (event: MouseEvent | PointerEvent) => void;
    onClose: () => void;
    showsArchive: boolean;
    onDragStart?: (event: DragEvent) => void;
  }
  let {
    session,
    isCurrent,
    inRaisedCard,
    groupKey,
    projectLabel,
    isGuest,
    isTooltipQuiet,
    renaming,
    onSelect,
    onStartRename,
    onRename,
    onRenameCancel,
    onMore,
    onClose,
    showsArchive,
    onDragStart,
  }: Props = $props();

  const status = $derived(sidebarStatusFor(session.attention));
  const titleIsEmphasized = $derived(
    shouldEmphasizeTitle(status, session.unread, isCurrent),
  );
  const recedes = $derived(shouldRecedeRow(status, session.unread, false, isCurrent));

  const sidebarStore = getSessionSidebarStore();
  const live = $derived(sidebarStore.liveFactsOf(session, session.attention));
  const label = $derived(attentionLabel(session.attention, session.limitResetsAt, live));

  let now = $state(Date.now());
  $effect(() => {
    if (status !== "running") return;
    return liveActivityClock.subscribe((value) => {
      now = value;
    });
  });

  const mark = $derived(
    resolveSidebarRowMark({
      status,
      unread: session.unread,
      woke: false,
      lifecycle: "active",
      runStartedAt: session.runStartedAt,
      manyRunning: false,
      completedAt: 0,
      snoozedUntil: 0,
      now,
      live,
    }),
  );

  let isTooltipOpen = $state(false);

  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let suppressNextClick = false;
  function startLongPress(event: PointerEvent) {
    if (event.pointerType !== "touch") return;
    longPressTimer = setTimeout(() => {
      suppressNextClick = true;
      onMore(event);
    }, 500);
  }
  function cancelLongPress() {
    if (longPressTimer) clearTimeout(longPressTimer);
    longPressTimer = null;
  }
</script>

{#snippet trailing()}
  <span
    class="relative ml-auto flex h-4 shrink-0 items-center justify-end {mark
      ? 'min-w-4'
      : ''}"
  >
    <span
      class="flex items-center pointer-fine:group-hover/session:pointer-events-none pointer-fine:group-hover/session:absolute pointer-fine:group-hover/session:right-0 pointer-fine:group-hover/session:opacity-0 pointer-fine:group-has-[:focus-visible]/session:pointer-events-none pointer-fine:group-has-[:focus-visible]/session:absolute pointer-fine:group-has-[:focus-visible]/session:right-0 pointer-fine:group-has-[:focus-visible]/session:opacity-0"
    >
      {#if mark?.kind === "glyph"}
        <TaskStatusGlyph
          status={mark.status}
          label={label || "Finished"}
          limitResetsAt={session.limitResetsAt}
        />
      {:else if mark?.kind === "dot"}
        <span
          class="flex shrink-0 items-center gap-2 {mark.mark === 'offline'
            ? 'text-muted-foreground'
            : isCurrent
              ? 'text-(--solus-status-working)'
              : 'text-[color-mix(in_oklch,var(--solus-status-working)_70%,transparent)]'}"
        >
          {#if mark.elapsed}
            <span class="shrink-0 text-sidebar-time font-medium tabular-nums">{mark.elapsed}</span>
          {/if}
          <span class="flex shrink-0 items-center">
            <DotMatrix mark={mark.mark} {label} />
          </span>
        </span>
      {/if}
    </span>

    {#if session.tabId && showsArchive}
      <span
        class="pointer-events-none absolute inset-y-0 right-0 -mr-1 flex items-center gap-px opacity-0 pointer-coarse:pointer-events-auto pointer-coarse:static pointer-coarse:opacity-100 pointer-fine:group-hover/session:pointer-events-auto pointer-fine:group-hover/session:static pointer-fine:group-hover/session:opacity-100 pointer-fine:group-has-[:focus-visible]/session:pointer-events-auto pointer-fine:group-has-[:focus-visible]/session:static pointer-fine:group-has-[:focus-visible]/session:opacity-100"
      >
        <button
          class="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-[color,background] duration-[120ms] hover:bg-[color-mix(in_oklch,var(--foreground)_7%,transparent)] hover:text-foreground"
          title="Archive"
          aria-label="Archive session"
          onclick={(event) => {
            event.stopPropagation();
            onClose();
          }}
        >
          <XIcon size={13} weight="bold" />
        </button>
      </span>
    {/if}
  </span>
{/snippet}

{#snippet title()}
  {#if renaming}
    <SessionNameInput
      value={session.label}
      class="text-workspace-chrome {titleIsEmphasized
        ? 'font-medium '
        : ''}"
      onCommit={onRename}
      onCancel={onRenameCancel}
    />
  {:else}
    <span
      class="min-w-0 flex-1 overflow-hidden text-workspace-chrome leading-[1.125rem] text-ellipsis whitespace-nowrap transition-[font-weight] duration-150 {titleIsEmphasized
        ? 'font-medium '
        : ''}">{session.label}</span
    >
  {/if}
{/snippet}

<TooltipUI.Root bind:open={isTooltipOpen} disabled={isTooltipQuiet}>
  <TooltipUI.Trigger>
    {#snippet child({ props: tooltipProps })}
<div
  {...mergeProps(tooltipProps, {
    onclick: (event: MouseEvent) => {
      if (suppressNextClick) {
        suppressNextClick = false;
        event.preventDefault();
        return;
      }
      if (!shouldActivateRenameableRow(event.detail)) return;
      isTooltipOpen = false;
      onSelect();
    },
    onpointerdown: startLongPress,
    onpointerup: cancelLongPress,
    onpointermove: cancelLongPress,
  })}
  {@attach closesRowTooltip({
    isOpen: () => isTooltipOpen,
    isQuiet: () => isTooltipQuiet,
    close: () => (isTooltipOpen = false),
  })}
  class="group/session relative flex h-9 cursor-pointer items-center gap-[0.5625rem] rounded-md pr-2 pl-2.5 transition-[background,color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring {inRaisedCard ? 'hover:bg-[color-mix(in_oklch,var(--foreground)_4%,transparent)]' : 'hover:bg-card hover:shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_10%,transparent),0_2px_6px_color-mix(in_oklch,var(--foreground)_8%,transparent)] dark:hover:bg-[color-mix(in_oklch,var(--card)_94%,white)]'} {recedes
    ? 'text-[color-mix(in_oklch,var(--solus-text-secondary)_75%,transparent)] hover:text-foreground'
    : 'text-foreground'} {isCurrent
    ? inRaisedCard
      ? 'bg-[color-mix(in_oklch,var(--foreground)_4%,transparent)]'
      : 'bg-card shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_10%,transparent),0_2px_6px_color-mix(in_oklch,var(--foreground)_8%,transparent)] dark:bg-[color-mix(in_oklch,var(--card)_94%,white)]'
    : ''}"
  role="treeitem"
  tabindex="-1"
  data-tab-id={session.tabId}
  data-nested-session=""
  data-slot="session-row"

  aria-selected={isCurrent}
  aria-label={session.label}
  ondblclick={onStartRename}
  oncontextmenu={onMore}
  draggable={!!onDragStart && !renaming}
  ondragstart={onDragStart}
  onpointercancel={cancelLongPress}
  onkeydown={(event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      isTooltipOpen = false;
      onSelect();
    }
  }}
>
  <span class="flex min-w-0 flex-1 items-center gap-[0.5625rem]">
    {@render title()}
    {#if !isGuest}<SessionRowHost serverId={session.serverId} />{/if}
    {@render trailing()}
  </span>
</div>
    {/snippet}
  </TooltipUI.Trigger>
  {#if isTooltipOpen}
    <SessionSidebarTooltip
      title={session.label}
      projectKey={session.projectKey}
      {groupKey}
      {projectLabel}
      branchName={session.branchName}
      serverId={session.serverId}
      {isGuest}
      provider={session.provider}
      modelId={session.modelId}
      attention={session.attention}
      limitResetsAt={session.limitResetsAt}
      {live}
    />
  {/if}
</TooltipUI.Root>
