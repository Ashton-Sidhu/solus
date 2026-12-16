<script lang="ts">
  import { getAbortSignal, tick, untrack } from "svelte";
  import { sessionGroupPreview, SESSION_GROUP_PAGE_SIZE } from "@solus/client-core/session-groups";
  import {
    AlarmClock as AlarmIcon,
    ChevronRight as ChevronRightIcon,
    GitBranch as GitBranchIcon,
    Workflow as AutomationIcon,
    User as UserIcon,
  } from "@lucide/svelte";
  import { attentionLabel } from "../../lib/sessionUtils";
  import { shouldActivateRenameableRow } from "../../lib/rename-input";
  import { liveActivityClock } from "../../lib/shared-clock";
  import { hosts } from "../../contexts/hosts/hosts.svelte";
  import { sessionListStore } from "../../contexts/workspace/session-list.store.svelte";
  import SidebarProviderStack from "./SidebarProviderStack.svelte";
  import { sidebarProviderLabel } from "./lib/sidebar-provider";
  import { providerMark } from "../insights/lib/provider";
  import SessionRowHost from "./SessionRowHost.svelte";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import PrChip from "./PrChip.svelte";
  import IssueChip from "./IssueChip.svelte";
  import type { Issue } from "@solus/contracts/task-types";
  import SessionPinButton from "./SessionPinButton.svelte";
  import SessionNameInput from "./SessionNameInput.svelte";
  import TaskStatusGlyph from "./TaskStatusGlyph.svelte";
  import NestedSessionRow from "./NestedSessionRow.svelte";
  import DotMatrix from "../ui/DotMatrix.svelte";
  import type { SidebarRowSampleHost } from "./lib/sidebar-row-preview";
  import SessionSidebarTooltip from "./SessionSidebarTooltip.svelte";
  import * as TooltipUI from "../ui/tooltip";
  import { mergeProps } from "bits-ui";
  import { closesRowTooltip } from "./lib/row-tooltip";
  import { getSessionSidebarStore, type SidebarSessionChild } from "../../contexts/workspace/session-sidebar.store.svelte";
  import {
    isGlyphStatus,
    sidebarStatusFor,
    resolveSidebarRowMark,
    sessionRowBranchName,
    shouldEmphasizeTitle,
    shouldRecedeRow,
    type PrChip as PrChipModel,
    type PrChoice,
    type SidebarSession,
  } from "./lib/sidebar-rows";
  import { groupActivityLabel, nestedRequestMark, nestedStateMarks, revealSessionGroup } from "./lib/session-tree";
  import {
    isSidebarRowItemShown,
    resolveSidebarRowLines,
    sidebarRowTightness,
    sidebarRowTokenOf,
    type SidebarRowCell,
    type SidebarRowItemId,
    type SidebarRowLayout,
  } from "./lib/sidebar-row-layout";
  import {
    DEFAULT_SIDEBAR_ROW_ACTIONS,
    isSidebarRowActionAvailable,
    isSidebarRowChoiceShown,
    type SidebarRowActionId,
    type SidebarRowChoices,
  } from "./lib/sidebar-row-hover";
  import type { SidebarRowCommandId } from "./lib/sidebar-row-commands";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import SidebarRowActions from "./SidebarRowActions.svelte";
  import { isAbsoluteHostPath } from "@solus/contracts/host-path";
  import UserAvatar from "../users/UserAvatar.svelte";
  import type { User } from "@solus/contracts/user";
  import { shareRoleText } from "../../contexts/workspace/shared-sessions";

  interface Props {
    task: SidebarSession;
    isPinned?: boolean;
    onTogglePin?: () => void;
    shareOwner?: User | null;
    prChip: PrChipModel | null;
    prChoices: PrChoice[];
    layout: SidebarRowLayout;
    actions?: SidebarRowChoices<SidebarRowActionId>;
    onCommand?: (id: SidebarRowCommandId) => void;
    isSample?: boolean;
    onPath: boolean;
    bulkSelected?: boolean;
    sessions: SidebarSessionChild[];
    isGuest: boolean;
    nestedSessions: SidebarSessionChild[];
    inFolder?: boolean;
    isNestedOpen: boolean;
    childQuery?: string;
    motionMs?: number;
    onToggleNested: () => void;
    onScreenTabId: string | null;
    renamingTabId: string | null;
    onSelect: (event?: MouseEvent) => void;
    isTooltipQuiet?: boolean;
    sampleHost?: SidebarRowSampleHost | null;
    onPressStart?: () => void;
    onRest?: (isResting: boolean) => void;
    onStartRename: (session: SidebarSessionChild | null) => void;
    onRename: (session: SidebarSessionChild | null, next: string) => void;
    onRenameCancel: () => void;
    onMore: (event: MouseEvent | PointerEvent) => void;
    canSnooze: boolean;
    onSnooze: (anchor: HTMLElement) => void;
    onWake: () => void;
    onComplete: () => void;
    onClose: () => void;
    onOpenPr: (choice: PrChoice) => void;
    onWarmPr?: (choice: PrChoice) => void;
    onUnlinkPr?: (choice: PrChoice) => (() => void) | null;
    onLinkPr?: () => void;
    onOpenIssue?: (taskId: string) => void;
    issuesOf?: () => readonly Issue[];
    onUnlinkIssue?: (task: Issue) => void;
    onLinkIssue?: () => void;
    onSelectSession: (session: SidebarSessionChild) => void;
    onMoreSession: (event: MouseEvent, session: SidebarSessionChild) => void;
    onCloseSession: (session: SidebarSessionChild) => void;
    onDragRow?: (event: DragEvent) => void;
    onDragSession?: (event: DragEvent, session: SidebarSessionChild) => void;
  }
  let {
    task,
    isPinned = false,
    onTogglePin,
    shareOwner = null,
    prChip,
    prChoices,
    layout,
    actions = DEFAULT_SIDEBAR_ROW_ACTIONS,
    onCommand,
    isSample = false,
    onPath,
    bulkSelected = false,
    sessions,
    isGuest,
    nestedSessions,
    inFolder = false,
    isNestedOpen,
    childQuery = "",
    motionMs = 150,
    onToggleNested,
    onScreenTabId,
    renamingTabId,
    onSelect,
    isTooltipQuiet = false,
    sampleHost = null,
    onPressStart,
    onRest,
    onStartRename,
    onRename,
    onRenameCancel,
    onMore,
    canSnooze,
    onSnooze,
    onWake,
    onComplete,
    onClose,
    onOpenPr,
    onWarmPr,
    onUnlinkPr,
    onLinkPr,
    onOpenIssue,
    issuesOf,
    onUnlinkIssue,
    onLinkIssue,
    onSelectSession,
    onMoreSession,
    onCloseSession,
    onDragRow,
    onDragSession,
  }: Props = $props();

  const isSnoozed = $derived(task.lifecycle === "snoozed");
  const offeredActions = $derived.by(() => {
    const facts = {
      hasTab: isSample || !!task.tabIds[0],
      canPin: isSample || !!onTogglePin,
      isPinned,
      canSnooze: isSample || canSnooze,
      isSnoozed,
      isDone: task.status === "done",
      isRunning: task.attention === "running",
      isUnread: task.unread,
      canDrive: isSample || canDriveSession(task.serverId, task.sessionId),
    };
    return actions.shown.filter((id) => isSidebarRowActionAvailable(id, facts));
  });
  const showsArchiveAction = $derived(isSidebarRowChoiceShown(actions, "archive"));

  const isShelved = $derived(task.lifecycle !== "active" && !task.share);
  const isSlim = $derived(inFolder || isShelved || isPinned);
  const hasStartedSessions = $derived(nestedSessions.length > 0 && !isShelved);
  const currentChild = $derived(
    onPath && hasStartedSessions
      ? nestedSessions.find((child) => !!child.tabId && child.tabId === onScreenTabId)
      : undefined,
  );
  const groupId = $props.id();
  let childLimit = $state(SESSION_GROUP_PAGE_SIZE);
  let keepChildren = $state(false);
  let revealOnOpen = false;
  const unreadCount = $derived(nestedSessions.filter(child => child.unread).length);
  const collapsedChild = $derived(!isNestedOpen ? currentChild : undefined);
  const parentLevel = $derived(inFolder ? 2 : 1);
  const duration = $derived(childQuery ? 0 : motionMs);

  function trackGroup(grid: HTMLElement) {
    const open = isNestedOpen;
    if (open) {
      keepChildren = true;
      if (!revealOnOpen) return;
      revealOnOpen = false;
    } else if (!untrack(() => keepChildren)) return;

    const signal = getAbortSignal();
    const transition = grid.getAnimations()[0];
    const finish = () => {
      if (signal.aborted) return;
      if (open) revealSessionGroup(grid, !!transition);
      else {
        keepChildren = false;
        childLimit = SESSION_GROUP_PAGE_SIZE;
      }
    };
    if (transition) void transition.finished.then(finish, finish);
    else finish();
  }

  function showMore(button: HTMLElement) {
    const group = button.parentElement;
    const previous = new Set(group?.querySelectorAll("[data-nested-session]"));
    childLimit = previous.size + SESSION_GROUP_PAGE_SIZE;
    void tick().then(() => {
      const next = [...(group?.querySelectorAll<HTMLElement>("[data-nested-session]") ?? [])].find(row => !previous.has(row));
      next?.focus();
    });
  }
  function toggleGroup() {
    revealOnOpen = !isNestedOpen;
    onToggleNested();
  }
  const isCardRaised = $derived(!!currentChild);
  const preview = $derived(
    hasStartedSessions && (isNestedOpen || keepChildren)
      ? sessionGroupPreview(
          nestedSessions,
          child => child.sessionId,
          child => child.parentSessionId,
          child => child === currentChild || isGlyphStatus(sidebarStatusFor(child.attention)) ||
            (!!childQuery && child.label.toLocaleLowerCase().includes(childQuery)),
          childLimit,
        )
      : null,
  );
  const nestedMarks = $derived(
    hasStartedSessions && (!isNestedOpen || !preview || preview.hiddenCount > 0) ? nestedStateMarks(nestedSessions) : [],
  );
  const nestedMarksLabel = $derived(
    nestedMarks
      .map((nested) =>
        nested.kind === "dot" ? `a session it started is ${nested.mark}` : `a session it started: ${nested.status}`,
      )
      .join("; "),
  );
  const nestedToggleLabel = $derived(
    `${isNestedOpen ? "Hide" : "Show"} ${nestedSessions.length} ${nestedSessions.length === 1 ? "child session" : "child sessions"}${unreadCount ? `, ${unreadCount} unread` : ""}`,
  );
  const branchName = $derived(sessionRowBranchName(task.branchName, sessions));
  const tooltipSession = $derived(sessions.length === 1 ? sessions[0] : null);
  const listedProviderSession = $derived(task.sessionId && sessions.length <= 1
    ? sessionListStore.listed(task.sessionId)
    : undefined);
  const provider = $derived(tooltipSession?.provider ?? listedProviderSession?.opensWith.provider ?? task.provider);
  const rowProvider = $derived(sessions.length <= 1 ? provider : null);
  const earlierProviders = $derived(listedProviderSession?.opensWith.provider === rowProvider
    ? listedProviderSession?.earlierProviders ?? tooltipSession?.earlierProviders
    : tooltipSession?.earlierProviders);
  const showsProvider = $derived(!isPinned && !!providerMark(rowProvider) && isSidebarRowItemShown(layout, "provider"));

  const isCloudCopyOnly = $derived(!!task.isCloudCopy && !hosts.hasExecution(task.serverId));
  const showsHost = $derived(!isCloudCopyOnly && !isGuest && !task.share && !isShelved && !isPinned && sessions.length <= 1 && !!(task.sessionId || tooltipSession));
  const lastRunServerId = $derived(task.sessionId ? sessionListStore.newestHostFor(task.sessionId, task.serverId) : null);
  const isCurrentSession = $derived(onPath && !currentChild);
  const titleIsEmphasized = $derived(
    shouldEmphasizeTitle(task.status, task.unread, isCurrentSession),
  );
  const recedes = $derived(
    shouldRecedeRow(task.status, task.unread, task.woke, isCurrentSession),
  );

  const showsPr = $derived(!!prChip && isSidebarRowItemShown(layout, "pullRequest"));
  const showsIssues = $derived(!!task.linkedTask && isSidebarRowItemShown(layout, "issues"));
  function hasContent(id: SidebarRowItemId): boolean {
    switch (id) {
      case "owner": return !!task.share;
      case "host": return showsHost;
      case "provider": return showsProvider;
      case "branch": return !!branchName;
      case "pullRequest": return showsPr;
      case "issues": return showsIssues;
      case "startedSessions": return hasStartedSessions;
      default: return true;
    }
  }
  const showsTime = $derived(isSidebarRowItemShown(layout, "status"));
  const rowLines = $derived(isSlim ? [] : resolveSidebarRowLines(layout, hasContent));
  const tightness = $derived(sidebarRowTightness(layout, rowLines.length));
  const titleToken = $derived(sidebarRowTokenOf(layout, "title"));
  const wrapsTitle = $derived(titleToken?.form === "wrap");
  const hostServerId = $derived(lastRunServerId ?? tooltipSession?.serverId ?? task.serverId);

  const runningSessionCount = $derived(
    sessions.filter((session) => session.attention === "running").length,
  );

  const sidebarStore = getSessionSidebarStore();
  const live = $derived(
    sidebarStore.liveFactsOf({ tabId: task.tabIds[0], sessionId: task.sessionId, serverId: task.serverId }, task.attention),
  );
  const stateLabel = $derived(attentionLabel(task.attention, task.limitResetsAt, live));

  let now = $state(Date.now());
  $effect(() => {
    const showsShelfClock = task.lifecycle === "snoozed" || (task.lifecycle === "completed" && !isPinned);
    if (task.status !== "running" && !showsShelfClock) return;
    return liveActivityClock.subscribe((value) => {
      now = value;
    });
  });

  const mark = $derived(
    resolveSidebarRowMark({
      status: task.status,
      unread: task.unread,
      woke: task.woke,
      lifecycle: task.lifecycle,
      isPinned,
      runStartedAt: task.runStartedAt,
      manyRunning: runningSessionCount > 1,
      completedAt: task.completedAt,
      snoozedUntil: task.snoozedUntil,
      now,
      live,
    }),
  );
  const nestedRequest = $derived(nestedRequestMark(mark, nestedMarks));

  const renamingRow = $derived(
    !!task.tabIds[0] && renamingTabId === task.tabIds[0],
  );

  let isTooltipOpen = $state(false);

  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let suppressNextClick = false;
  function startPress(event: PointerEvent) {
    if (event.button === 0) onPressStart?.();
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

{#snippet stateMark()}
  {#if nestedRequest}
    <span class="flex shrink-0 items-center" title="A session it started needs you">
      <TaskStatusGlyph status={nestedRequest.status} label="A session it started needs you" showsWord={false} />
    </span>
  {:else if mark?.kind === "glyph"}
    <TaskStatusGlyph
      status={mark.status}
      label={stateLabel || "Finished"}
      limitResetsAt={task.limitResetsAt}
    />
  {:else if mark?.kind === "woke"}
    <span
      class="flex shrink-0 items-center text-[color-mix(in_oklch,var(--primary)_72%,var(--foreground))]"
      role="img"
      aria-label="Snooze reminder"
      title="Snooze reminder"
    >
      <AlarmIcon size={14} />
    </span>
  {:else if mark?.kind === "dot" && hasStartedSessions}
    <span class="text-chrome-dense whitespace-nowrap text-muted-foreground tabular-nums" title={stateLabel}>
      {showsTime && mark.elapsed ? mark.elapsed : groupActivityLabel(mark.mark)}
    </span>
  {:else if mark?.kind === "dot"}
    <span
      class="flex shrink-0 items-center gap-2 {mark.mark === 'offline'
        ? 'text-muted-foreground'
        : isCurrentSession
          ? 'text-(--solus-status-working)'
          : 'text-[color-mix(in_oklch,var(--solus-status-working)_70%,transparent)]'}"
    >
      {#if mark.elapsed && showsTime}
        <span class="shrink-0 text-sidebar-time font-medium tabular-nums">{mark.elapsed}</span>
      {/if}
      <span class="flex shrink-0 items-center">
        <DotMatrix mark={mark.mark} label={stateLabel} />
      </span>
    </span>
  {:else if mark?.kind === "wake"}
    <span
      class="shrink-0 text-sidebar-time tabular-nums text-(--solus-status-unread)"
      title={`Wakes ${new Date(task.snoozedUntil).toLocaleString()}`}
      >{mark.label}</span
    >
  {:else if mark?.kind === "age"}
    <span
      class="shrink-0 text-sidebar-time tabular-nums text-muted-foreground"
      title={`Completed ${new Date(task.completedAt).toLocaleString()}`}
      >{mark.label}</span
    >
  {:else if nestedMarks.length > 0}

    <span
      class="flex shrink-0 items-center gap-[0.1875rem]"
      role="img"
      aria-label={nestedMarksLabel}
      title={nestedMarksLabel}
    >
      {#each nestedMarks as nested, index (index)}
        <span class="flex shrink-0 items-center">
          {#if nested.kind === "glyph"}
            <TaskStatusGlyph status={nested.status} label="" showsWord={false} />
          {:else}
            <span class="text-chrome-dense text-muted-foreground">{groupActivityLabel(nested.mark)}</span>
          {/if}
        </span>
      {/each}
    </span>
  {/if}
{/snippet}

{#snippet trailingSlot(pushesToEnd: boolean)}
  {@const hasMark = !!mark || nestedMarks.length > 0}
  {@const hasActions = (isSample || !!(task.tabIds[0] || task.sessionId)) && offeredActions.length > 0}
  {@const isEmptySlimSlot = isSlim && !hasMark}
  <span
    class="h-5 shrink-0 items-center justify-end {pushesToEnd ? 'ml-auto' : ''} {hasMark ? 'min-w-[1.75rem]' : ''} {isEmptySlimSlot
      ? hasActions
        ? 'absolute flex pointer-coarse:relative pointer-fine:group-hover/row:relative pointer-fine:group-has-[:focus-visible]/row:relative'
        : 'hidden'
      : 'relative flex'}"
  >
    <span
      class="flex items-center pointer-fine:group-hover/row:pointer-events-none pointer-fine:group-hover/row:absolute pointer-fine:group-hover/row:right-0 pointer-fine:group-hover/row:opacity-0 pointer-fine:group-has-[:focus-visible]/row:pointer-events-none pointer-fine:group-has-[:focus-visible]/row:absolute pointer-fine:group-has-[:focus-visible]/row:right-0 pointer-fine:group-has-[:focus-visible]/row:opacity-0"
    >
      {@render stateMark()}
    </span>

    {#if hasActions}
      <span
        class="pointer-events-none absolute inset-y-0 right-0 -mr-1 flex items-center gap-px opacity-0 pointer-coarse:pointer-events-auto pointer-coarse:static pointer-coarse:opacity-100 pointer-fine:group-hover/row:pointer-events-auto pointer-fine:group-hover/row:static pointer-fine:group-hover/row:opacity-100 pointer-fine:group-has-[:focus-visible]/row:pointer-events-auto pointer-fine:group-has-[:focus-visible]/row:static pointer-fine:group-has-[:focus-visible]/row:opacity-100"
      >
        <SidebarRowActions
          actions={offeredActions}
          onPin={() => onTogglePin?.()}
          {onSnooze}
          {onWake}
          {onComplete}
          onArchive={onClose}
          onRename={() => onStartRename(null)}
          onMore={(event) => onMore(event)}
          onCommand={(id) => onCommand?.(id)}
        />
      </span>
    {/if}
  </span>
{/snippet}

{#snippet startedSessionsChip()}
  {#if hasStartedSessions}
    <button
      type="button"
      class="relative -mx-1 flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1 text-chrome-shelf font-normal text-muted-foreground transition-colors duration-100 before:absolute before:-inset-x-1 before:-inset-y-0.5 hover:bg-foreground/[0.06] hover:text-foreground active:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
      aria-expanded={isNestedOpen}
      aria-controls={isNestedOpen ? groupId : undefined}
      aria-label={nestedToggleLabel}
      title={nestedToggleLabel}
      onkeydown={(event) => {
        if (!event.key.startsWith("Arrow")) event.stopPropagation();
      }}
      onpointerdown={(event) => event.stopPropagation()}
      ondblclick={(event) => event.stopPropagation()}
      onclick={(event) => {
        event.stopPropagation();
        isTooltipOpen = false;
        toggleGroup();
      }}
    >
      <span class="tabular-nums {!isNestedOpen && unreadCount ? 'font-semibold text-foreground' : 'opacity-80'}">{nestedSessions.length}</span>
      <span class="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
        <ChevronRightIcon size={14} class="transition-transform duration-(--group-duration) ease-out motion-reduce:transition-none {isNestedOpen ? 'rotate-90' : ''}" />
      </span>
    </button>
  {/if}
{/snippet}

{#snippet prChipCell()}
  <span
    class="flex shrink-0 items-center transition-opacity duration-150 {recedes
      ? 'opacity-75 group-hover/row:opacity-100'
      : ''}"
  >
    <PrChip serverId={task.serverId} chip={prChip!} choices={prChoices} onOpen={onOpenPr} onWarm={onWarmPr} onUnlink={onUnlinkPr} onLink={onLinkPr} />
  </span>
{/snippet}

{#snippet issueChipCell()}
  <span
    class="flex min-w-0 shrink-0 items-center transition-opacity duration-150 {recedes
      ? 'opacity-75 group-hover/row:opacity-100'
      : ''}"
  >
    <IssueChip
      linked={task.linkedTask!}
      issuesOf={issuesOf ?? (() => [])}
      onOpen={onOpenIssue ?? (() => {})}
      onUnlink={onUnlinkIssue}
      onLink={onLinkIssue}
    />
  </span>
{/snippet}

{#snippet rowCell(cell: SidebarRowCell)}
  {#if cell.separated}
    <span class="shrink-0 text-chrome-dense opacity-70" aria-hidden="true">·</span>
  {/if}
  {#if cell.token.id === "spacer"}
    <span class="mx-[calc(var(--row-gap)/-2)] min-w-0 flex-1" aria-hidden="true"></span>
  {:else if cell.token.id === "title"}
    {@render rowTitle()}
  {:else if cell.token.id === "status"}
    {@render trailingSlot(cell.endsLine)}
  {:else if cell.token.id === "projectIcon"}
    <ProjectFavicon
      projectKey={task.groupKey}
      projectId={task.projectId}
      class="size-4 shrink-0 opacity-70 pointer-fine:[&_.lucide-icon]:size-[82%]"
    />
  {:else if cell.token.id === "projectName"}
    <span class="min-w-0 overflow-hidden text-chrome-dense text-ellipsis whitespace-nowrap opacity-70">{task.projectLabel}</span>
  {:else if cell.token.id === "owner" && task.share}
    <span
      class="flex min-w-0 shrink items-center gap-1 opacity-70"
      title={shareOwner ? `${shareOwner.displayName} · ${shareRoleText(task.share.role)}` : shareRoleText(task.share.role)}
    >
      {#if shareOwner}
        <UserAvatar user={shareOwner} size={14} />
      {:else}
        <span
          class="flex size-3.5 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklch,var(--foreground)_10%,transparent)] text-muted-foreground"
          aria-hidden="true"
        >
          <UserIcon size={10} />
        </span>
      {/if}
    </span>
  {:else if cell.token.id === "host"}
    <SessionRowHost serverId={hostServerId} sample={sampleHost} lastRun={!!lastRunServerId} form={cell.token.form} class="opacity-70" />
  {:else if cell.token.id === "branch" && branchName}
    <span
      class="flex min-w-0 max-w-[45%] items-center gap-1 text-chrome-dense text-muted-foreground opacity-70 {cell.token.form === 'compact' ? 'shrink-0' : ''}"
      title={branchName}
    >
      <GitBranchIcon size={12} class="size-3 shrink-0" aria-hidden="true" />
      {#if cell.token.form !== "compact"}
        <span class="min-w-0 truncate">{branchName}</span>
      {/if}
    </span>
  {:else if cell.token.id === "pullRequest"}
    {@render prChipCell()}
  {:else if cell.token.id === "issues" && showsIssues}
    {@render issueChipCell()}
  {:else if cell.token.id === "provider"}
    <SidebarProviderStack provider={rowProvider} {earlierProviders} />
  {:else if cell.token.id === "startedSessions"}
    {@render startedSessionsChip()}
  {/if}
{/snippet}

{#snippet rowTitle()}
  {#if renamingRow}
    <SessionNameInput
      value={task.title}
      class="text-workspace-chrome {titleIsEmphasized ? 'font-medium' : ''}"
      onCommit={(next) => onRename(null, next)}
      onCancel={onRenameCancel}
    />
  {:else}
    {#if task.automationId}
      <AutomationIcon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    {/if}
    <span
      class="min-w-0 flex-1 overflow-hidden text-workspace-chrome transition-[font-weight] duration-150 {wrapsTitle && !isSlim
        ? 'line-clamp-2 leading-[1.1875rem] break-words'
        : 'text-ellipsis whitespace-nowrap'} {titleIsEmphasized
        ? 'font-medium'
        : ''}">{task.automationName ?? task.title}</span
    >
  {/if}
{/snippet}



<!-- svelte-ignore a11y_no_static_element_interactions -->


<div
  class="group/task relative isolate -mx-2 rounded-lg px-2 before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-lg before:bg-card before:shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_10%,transparent),0_2px_6px_color-mix(in_oklch,var(--foreground)_8%,transparent)] before:transition-opacity before:duration-150 before:content-[''] motion-reduce:before:transition-none dark:before:bg-[color-mix(in_oklch,var(--card)_94%,white)] {isCardRaised
    ? 'before:opacity-100'
    : 'before:opacity-0'}"
  style:--group-duration={hasStartedSessions ? `${duration}ms` : undefined}
  style:--primary={hasStartedSessions ? "var(--foreground)" : undefined}
  style:--ring={hasStartedSessions ? "var(--muted-foreground)" : undefined}
  data-slot="session-row"
  data-active={isCurrentSession || !!collapsedChild || undefined}
  onpointerenter={() => onRest?.(true)}
  onpointerleave={() => onRest?.(false)}
  onfocusin={() => onRest?.(true)}
  onfocusout={() => onRest?.(false)}>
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
        onSelect(event);
      },
      onpointerdown: startPress,
      onpointerup: cancelLongPress,
      onpointermove: cancelLongPress,
    })}
    {@attach closesRowTooltip({
      isOpen: () => isTooltipOpen,
      isQuiet: () => isTooltipQuiet,
      close: () => (isTooltipOpen = false),
    })}
    class="group/row relative -mx-2 flex cursor-pointer items-center gap-[0.5625rem] rounded-lg pr-2 {inFolder ? 'pl-[2.1875rem]' : 'pl-[0.625rem]'} transition-[background,color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring {isCardRaised ? 'hover:bg-[color-mix(in_oklch,var(--foreground)_4%,transparent)]' : 'hover:bg-card hover:shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_10%,transparent),0_2px_6px_color-mix(in_oklch,var(--foreground)_8%,transparent)] dark:hover:bg-[color-mix(in_oklch,var(--card)_94%,white)]'} {isCurrentSession && !isCardRaised
 ? 'supports-[overflow-clip-margin:0.5rem]:bg-card supports-[overflow-clip-margin:0.5rem]:shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_10%,transparent),0_2px_6px_color-mix(in_oklch,var(--foreground)_8%,transparent)] dark:supports-[overflow-clip-margin:0.5rem]:bg-[color-mix(in_oklch,var(--card)_94%,white)]'
 : ''} {bulkSelected
 ? 'bg-[color-mix(in_oklch,var(--primary)_9%,transparent)]'
 : ''} {isSlim ? 'h-[2.25rem]' : tightness === 0 ? 'py-2' : tightness === 1 ? 'py-1.5' : 'py-1'} {recedes
 ? 'text-[color-mix(in_oklch,var(--solus-text-secondary)_75%,transparent)] hover:text-foreground'
 : 'text-foreground'}"
    role="treeitem"
    tabindex="0"
    data-row-key={task.key}
    aria-level={parentLevel}
    aria-owns={hasStartedSessions && isNestedOpen ? groupId : undefined}
    aria-selected={isCurrentSession || !!collapsedChild}
    aria-expanded={hasStartedSessions ? isNestedOpen : undefined}
    aria-label={`${task.automationName ?? task.title}${collapsedChild ? `, reading ${collapsedChild.label}` : ""}${hasStartedSessions ? `, ${nestedToggleLabel}` : ""}${task.automationId ? ", automation" : ""}${nestedRequest ? " — a session it started needs you" : mark?.kind === "glyph" || mark?.kind === "dot" ? ` — ${stateLabel || "unread"}` : ""}${showsProvider ? `. ${sidebarProviderLabel(rowProvider, earlierProviders)}` : ""}`}
    title={task.snoozeNote && task.snoozedUntil > 0 && task.snoozedUntil <= Date.now()
      ? `Snooze reminder: ${task.snoozeNote}`
      : task.lifecycle === "snoozed" && task.snoozeNote
        ? task.snoozeNote
        : undefined}
    ondblclick={() => onStartRename(null)}
    oncontextmenu={onMore}
    draggable={!!onDragRow && !renamingRow}
    ondragstart={onDragRow}
    onpointercancel={cancelLongPress}
    onkeydown={(event) => {
      if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        onSelect();
      }
    }}
  >
    {#if isPinned && onTogglePin}
      <SessionPinButton isPinned onToggle={onTogglePin} />
    {/if}
    {#if isSlim}

      {#if !inFolder && isSidebarRowItemShown(layout, "projectIcon")}
        <span
          class="flex size-4 shrink-0 items-center justify-center transition-[filter,opacity] duration-150 {onPath
            ? ''
            : 'opacity-45 grayscale group-hover/row:opacity-100 group-hover/row:grayscale-0'}"
          aria-hidden="true"
        >
          <ProjectFavicon
            projectKey={task.groupKey}
            projectId={task.projectId}
            class="size-4 pointer-fine:[&_.lucide-icon]:size-[82%]"
          />
        </span>
      {/if}
      {@render rowTitle()}
      {#if showsProvider}
        <SidebarProviderStack provider={rowProvider} {earlierProviders} />
      {/if}
      {#if showsHost && isSidebarRowItemShown(layout, "host")}
        <SessionRowHost serverId={hostServerId} sample={sampleHost} lastRun={!!lastRunServerId} form={sidebarRowTokenOf(layout, "host")?.form} />
      {/if}
      {#if showsIssues}
        {@render issueChipCell()}
      {/if}
      {#if showsPr}
        {@render prChipCell()}
      {/if}
      {@render trailingSlot(true)}
      {#if isSidebarRowItemShown(layout, "startedSessions")}
        {@render startedSessionsChip()}
      {/if}
    {:else}
      <span class="flex min-w-0 flex-1 flex-col">
        {#each rowLines as row, index (row.line)}
          {@const holdsTitle = titleToken !== null && row.cells.some((cell) => cell.token.id === "title")}
          <span
            class="flex min-w-0 items-center gap-(--row-gap) {holdsTitle
              ? '[--row-gap:0.5625rem]'
              : '[--row-gap:0.375rem]'} {index === 0 ? '' : tightness === 0 ? 'mt-2' : tightness === 1 ? 'mt-1.5' : 'mt-[0.3125rem]'} {holdsTitle && wrapsTitle
              ? layout.sameHeight
                ? 'h-[2.375rem]'
                : 'min-h-[1.1875rem]'
              : 'h-[1.1875rem]'}"
          >
            {#each row.cells as cell (cell.token.key)}
              {@render rowCell(cell)}
            {/each}
          </span>
        {/each}
      </span>
    {/if}
  </div>
      {/snippet}
    </TooltipUI.Trigger>
    <SessionSidebarTooltip
      title={task.title}
      projectKey={task.projectKey}
      groupKey={task.groupKey}
      projectId={task.projectId}
      projectLabel={task.projectLabel}
      taskTitle={task.linkedTask?.title}
      taskOthers={task.linkedTask?.others}
      {branchName}
      serverId={lastRunServerId ?? tooltipSession?.serverId ?? task.serverId}
      isCloudCopy={isCloudCopyOnly}
      {isGuest}
      {provider}
      modelId={tooltipSession?.modelId}
      attention={task.attention}
      limitResetsAt={task.limitResetsAt}
      {live}
      lifecycle={task}
      pullRequest={prChoices[0] ? `#${prChoices[0].number} ${prChoices[0].title}` : undefined}
      ownerName={shareOwner?.displayName}
      path={task.worktreePath ?? (isAbsoluteHostPath(task.projectKey) ? task.projectKey : undefined)}
      createdAt={task.createdAt}
      {sampleHost}
    />
  </TooltipUI.Root>

  {#if currentChild}
    <div
      class="grid transition-[grid-template-rows,opacity] duration-(--group-duration) ease-out motion-reduce:transition-none {isNestedOpen ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'}"
      aria-hidden={isNestedOpen}
    >
      <div class="min-h-0 min-w-0 overflow-y-clip">
        <div class="truncate pb-1.5 pl-5 text-chrome-dense font-medium text-foreground" title={currentChild.label}>
          <span class="text-muted-foreground">Reading</span> {currentChild.label}
        </div>
      </div>
    </div>
  {/if}
  {#if hasStartedSessions}
    <div
      {@attach trackGroup}
      id={groupId}
      role="group"
      aria-label={`Sessions started by ${task.title}`}
      inert={!isNestedOpen}
      class="grid transition-[grid-template-rows] duration-(--group-duration) ease-out motion-reduce:transition-none {isNestedOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}"
    >
      <div class="min-h-0 min-w-0 overflow-y-clip">
        {#if preview}
          <div class="relative space-y-0.5 pt-1 pb-1.5 before:pointer-events-none before:absolute before:top-1 before:bottom-1.5 before:-left-1.5 before:w-px before:bg-foreground/12 {inFolder ? 'ml-8' : 'ml-4'}">
            {#each preview.rows as { child: listed, depth, parent } (listed.tabId ?? listed.sessionId)}
              <NestedSessionRow
                session={listed}
                parentServerId={hostServerId}
                parentTitle={parent?.label ?? task.title}
                level={parentLevel + depth}
                {depth}
                isCurrent={listed === currentChild}
                groupKey={task.groupKey}
                projectLabel={task.projectLabel}
                {isGuest}
                {isTooltipQuiet}
                renaming={!!listed.tabId && renamingTabId === listed.tabId}
                onRename={(next) => onRename(listed, next)}
                {onRenameCancel}
                onStartRename={() => onStartRename(listed)}
                onSelect={() => onSelectSession(listed)}
                onMore={(event) => onMoreSession(event, listed)}
                onClose={() => onCloseSession(listed)}
                showsArchive={showsArchiveAction}
                onDragStart={onDragSession ? (event) => onDragSession(event, listed) : undefined}
              />
            {/each}
            {#if preview.hiddenCount}
              <button
                type="button"
                role="treeitem"
                data-nested-session-more=""
                aria-selected="false"
                aria-level={parentLevel + 1}
                class="flex h-9 w-full cursor-pointer items-center rounded-md pl-2.5 text-workspace-chrome text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                onclick={(event) => showMore(event.currentTarget)}
              >Show more ({preview.hiddenCount} hidden)</button>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>
