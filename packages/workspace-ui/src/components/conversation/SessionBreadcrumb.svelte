<script lang="ts">
  import { PAGE_SOFT_ICON_BTN } from "../../lib/page-chrome";
  import { CONVERSATION_BREADCRUMB_OFFSET } from "./lib/find";
  import {
    BAND_ACTION,
    BAND_SHARE,
    CRUMB_BUTTON,
    MENU_HEADING,
    MENU_LABEL,
    MENU_ROW,
    MENU_ROW_CLOSABLE,
    ROW_CLOSE,
    ROW_STATUS,
    TASK_MENU_ROW,
  } from "./lib/breadcrumb-styles";
  import {
    Undo2 as ArrowUUpLeftIcon,
    ChevronDown as CaretDownIcon,
    FolderOpen as FolderOpenIcon,
    Plus as PlusIcon,
    PanelLeft as SidebarSimpleIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import { codebasesStore, getWorkspaceContext, getSessionSidebarStore, groupKeyFor, hosts } from "../../contexts";
  import { frameChrome } from "../layout/frame-chrome.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import { comboHint } from "../../lib/keybindings/manifest";
  import {
    getAttentionMark,
    hasSessionStarted,
    liveDotMark,
    sessionName,
  } from "../../lib/sessionUtils";
  import { homeGitDetails } from "../../lib/git-context";
  import { projectDirLabel } from "../../lib/paths";
  import {
    existingTaskId,
    type SessionDraft,
  } from "../../contexts/workspace/session-draft.svelte";
  import type { SidebarSessionChild } from "../../contexts/workspace/session-sidebar.store.svelte";
  import { projectsStore } from "../../contexts/projects/projects.store.svelte";
  import * as Breadcrumb from "../ui/breadcrumb";
  import * as Command from "../ui/command";
  import { MenuSearch } from "../ui/menu";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import ShareButton from "../sharing/ShareButton.svelte";
  import SessionPresence from "../presence/SessionPresence.svelte";
  import { presenceStore } from "../../contexts/presence/presence.store.svelte";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { needsLabel } from "../presence/lib/actor-name";
  import SessionNameInput from "../session/SessionNameInput.svelte";
  import DotMatrix from "../ui/DotMatrix.svelte";
  import { sidebarStatusFor, type SidebarSession } from "../session/lib/sidebar-rows";
  import {
    breadcrumbLeafLabels,
    breadcrumbTaskGroups,
    breadcrumbTaskMatches,
    completedSectionExpanded,
    projectNote,
    statusColor,
    statusNote,
    type BreadcrumbDraftMode,
    type CompletedSectionOverride,
  } from "./lib/session-breadcrumb";
  import { checkoutGit, checkoutPlace, codebaseOf, openFolder, projectHome, runHost, runDirectoryName, checkoutHost } from "../../contexts/workspace/run-location";

  interface Props {
    tabId: string;
    draft?: SessionDraft | null;
    showNewSessionAction?: boolean;
    variant?: "floating" | "inline";
    showProjectPanelAction?: boolean;
    projectPanelOpen?: boolean;
    onProjectPanelToggle?: () => void;
    onClose?: () => void;
    closeLabel?: string;
  }
  let {
    tabId,
    draft = null,
    showNewSessionAction = true,
    variant = "floating",
    showProjectPanelAction = true,
    projectPanelOpen,
    onProjectPanelToggle,
    onClose,
    closeLabel = "Close pane",
  }: Props = $props();

  const session = getWorkspaceContext();
  const bandSession = $derived(session.sessionFor(tabId));
  const bandSessionName = $derived(
    bandSession ? sessionName(bandSession, (automationId, serverId) => sidebarStore.automationName(automationId, serverId)) : "",
  );
  const canDrive = $derived(
    canDriveSession(session.serverIdFor(tabId), bandSession?.id),
  );
  const sidebarStore = getSessionSidebarStore();
  let taskQuery = $state("");

  const draftTaskId = $derived(draft ? existingTaskId(draft.task) : null);
  const task = $derived(draft ? null : sidebarStore.rowForTab(tabId));
  const crumbTaskId = $derived(draft ? draftTaskId : (task?.linkedTask?.taskId ?? null));
  const sessions = $derived(draft ? [] : sidebarStore.sessionsForTab(tabId));
  const projectKey = $derived(
    draft
      ? (homeGitDetails(
          runDirectoryName(draft.run),
          checkoutGit(draft.run) ?? null,
          null,
        ).projectRoot ??
          runDirectoryName(draft.run))
      : (task?.projectKey ?? "~"),
  );
  const projectGroupKey = $derived(
    draft ? groupKeyFor(runHost(draft.run), projectKey) : (task?.groupKey ?? "~"),
  );
  const codebaseId = $derived(draft ? codebaseOf(draft.run) : (task?.codebaseId ?? null));
  const projectOption = $derived(
    sidebarStore.projectSummaries.find((summary) => summary.project.key === projectGroupKey)?.project ?? null,
  );
  const projectLabel = $derived(
    projectOption?.label ?? (draft ? projectDirLabel(projectKey) : (task?.projectLabel ?? "~")),
  );
  const crumbLabel = $derived((codebaseId ? codebasesStore.codebaseOf(codebaseId)?.name : undefined) ?? projectLabel);
  const tasksInProject = $derived(sidebarStore.rowsForProject(projectGroupKey));
  const filteredTasksInProject = $derived(
    tasksInProject.filter((item) =>
      breadcrumbTaskMatches(item.title, taskQuery),
    ),
  );
  const taskGroups = $derived(breadcrumbTaskGroups(filteredTasksInProject));
  let completedOverride = $state<CompletedSectionOverride | null>(null);
  const completedVisible = $derived(
    completedSectionExpanded(
      completedOverride,
      taskQuery,
      taskGroups.completed.length,
    ),
  );
  const current = $derived(sessions.find((child) => child.tabId === tabId));
  const displayedSession = $derived(session.sessionFor(tabId));
  const draftMode = $derived.by((): BreadcrumbDraftMode => {
    const target = draft?.task ?? displayedSession?.task;
    if (!draft && hasSessionStarted(displayedSession)) return null;
    return target?.kind === "existing" ? "existing-task" : "no-task";
  });
  const leafLabels = $derived(
    breadcrumbLeafLabels(
      draft
        ? ((draftTaskId ? session.issuesStore.peek(draftTaskId)?.title : null) ?? null)
        : (task?.linkedTask?.title ?? null),
      current?.label ?? "Session",
      draftMode,
    ),
  );
  const taskSyncOps = $derived(
    crumbTaskId ? session.outboxStore.pendingOpsFor("tasks", crumbTaskId) : [],
  );
  const taskSyncFailed = $derived(
    taskSyncOps.some((op) => op.state === "failed"),
  );
  const currentStatus = $derived(sidebarStatusFor(current?.attention ?? null));
  const currentLive = $derived(current ? sidebarStore.liveFactsOf(current, current.attention) : {});
  const statusIcon = $derived(getAttentionMark(current?.attention ?? null, currentLive));
  const currentStatusColor = $derived(statusColor(currentStatus));
  const currentNeeds = $derived(
    needsLabel(
      bandSession?.permissionQueue[0]?.turnAuthor ??
        bandSession?.questionQueue[0]?.turnAuthor,
      presenceStore.currentUserId(session.serverIdFor(tabId)),
    ),
  );

  let menu = $state<"project" | "task" | "session" | null>(null);
  let bandEl = $state<HTMLElement | null>(null);

  function toggleMenu(kind: "project" | "session") {
    menu = menu === kind ? null : kind;
  }

  $effect(() => {
    if (!menu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && bandEl?.contains(event.target))
        return;
      menu = null;
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      menu = null;
      requestInputFocus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeydown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeydown, true);
    };
  });
  let renamingTabId = $state<string | null>(null);
  let sessionMenuAnchor = $state<HTMLElement | null>(null);
  let contextMenu = $state<
    | { kind: "session"; child: SidebarSessionChild; x: number; y: number }
    | null
  >(null);

  function openRowContextMenu(event: MouseEvent, item: SidebarSession) {
    event.preventDefault();
    event.stopPropagation();
    menu = null;
    const child = sidebarStore
      .sessionsFor(item)
      .find((candidate) => candidate.tabId === tabId);
    if (child)
      contextMenu = {
        kind: "session",
        child,
        x: event.clientX,
        y: event.clientY,
      };
  }

  function openChildContextMenu(event: MouseEvent, child: SidebarSessionChild) {
    event.preventDefault();
    event.stopPropagation();
    menu = null;
    contextMenu = {
      kind: "session",
      child,
      x: event.clientX,
      y: event.clientY,
    };
  }

  function selectTask(next: SidebarSession) {
    menu = null;
    if (draft) {
      draft.task = next.linkedTask
        ? { kind: "existing", issueId: next.linkedTask.taskId }
        : { kind: "none" };
    } else {
      void sidebarStore.selectTask(next);
    }
    requestInputFocus();
  }

  function openTaskPicker() {
    if (menu !== "task") {
      taskQuery = "";
      completedOverride = null;
    }
    menu = "task";
  }

  function toggleTaskPicker() {
    if (menu === "task") menu = null;
    else openTaskPicker();
  }

  function selectSession(next: SidebarSessionChild) {
    menu = null;
    void sidebarStore.selectChild(next);
    requestInputFocus();
  }

  function closeRow(item: SidebarSession) {
    if (item.key === task?.key) menu = null;
    sidebarStore.removeRow(item);
    requestInputFocus();
  }

  async function completeTask(item: SidebarSession) {
    try {
      await sidebarStore.completeTask(item);
    } catch (error) {
      toasts.error("Couldn't complete session", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      requestInputFocus();
    }
  }

  function closeSession(childTabId: string) {
    if (childTabId === tabId) menu = null;
    sidebarStore.closeTabs([childTabId]);
    requestInputFocus();
  }

  function pickProject(leadTaskKey: string, nextGroupKey: string) {
    menu = null;
    const host = draft ? checkoutHost(draft.run) : null;
    const nextPath = draft && host ? projectsStore.checkoutPathOn(host, nextGroupKey) : null;
    if (draft && host && nextPath) {
      draft.moveTo(openFolder(draft.run.location, { serverId: host, path: nextPath }));
      void session.environment.refresh(host, nextPath);
    } else {
      const mostUrgent = sidebarStore.allRows.find(
        (item) => item.key === leadTaskKey,
      );
      if (mostUrgent) void sidebarStore.selectTask(mostUrgent);
    }
    requestInputFocus();
  }

  const canStartSessions = $derived(hosts.get(session.serverIdFor(tabId))?.me.may("host.sessions.start") ?? true);

  async function newSession() {
    menu = null;
    session.drafts.openSessionDraft({ via: "click", sourceId: tabId });
    requestInputFocus();
  }

  function newFreshSession() {
    menu = null;
    session.drafts.openSessionDraft({
      freshTask: true,
      via: "click",
      sourceId: tabId,
    });
    requestInputFocus();
  }

  const isProjectPanelOpen = $derived(
    projectPanelOpen ?? frameChrome.projectPanelOpen,
  );

  function toggleProjectPanel() {
    if (onProjectPanelToggle) {
      onProjectPanelToggle();
      return;
    }
    frameChrome.toggleProjectPanelFromFrame?.();
    requestInputFocus();
  }
</script>

{#snippet taskRow(item: SidebarSession)}
  {@const note = statusNote(item.status)}
  <div class="group/row relative">
    <Command.Item
      value="{item.title} {item.id}"
      class={TASK_MENU_ROW}
      data-menu-current={item.key === task?.key ? "" : undefined}
      onSelect={() => selectTask(item)}
      oncontextmenu={(event) => openRowContextMenu(event, item)}
    >
      <span class={MENU_LABEL}>{item.title}</span>
      {#if item.status === "running" || item.status === "starting"}
        {@const dot = liveDotMark(item.attention, sidebarStore.liveFactsOf({ tabId: item.tabIds[0], sessionId: item.sessionId, serverId: item.serverId }, item.attention))}
        <span
          class="{ROW_STATUS} {dot === 'offline' ? 'text-muted-foreground' : 'text-(--solus-status-working)'}"
          role="img"
          aria-label={note?.text}
          title={note?.text}
        >
          <DotMatrix mark={dot ?? "working"} />
        </span>
      {:else if note}
        <span class={ROW_STATUS} style:color={note.color}>{note.text}</span>
      {/if}
    </Command.Item>
    <button
      type="button"
      class={ROW_CLOSE}
      title="Archive session"
      aria-label="Archive {item.title}"
      onclick={() => closeRow(item)}
    >
      <XIcon size={14} weight="bold" />
    </button>
  </div>
{/snippet}

{#if task || draft}
  {#if variant === "floating"}
    <div
      class="pointer-events-none absolute inset-x-0 top-0 z-[2]"
      style="height:{CONVERSATION_BREADCRUMB_OFFSET}px;background:linear-gradient(to bottom, var(--background) 60%, transparent)"
      aria-hidden="true"
    ></div>
  {/if}

  <div
    bind:this={bandEl}
    class="workspace-titlebar crumb-band @container z-[3] flex items-center gap-px text-workspace-chrome {variant ===
    'inline'
      ? 'crumb-band--inline relative h-full min-w-0 flex-1 px-1'
      : 'absolute inset-x-0 top-1 h-[2.875rem] pr-3.5'}"
    style={variant === "floating"
      ? "padding-left:max(1.125rem, var(--solus-chrome-lead-inset, 0px))"
      : undefined}
  >
    <Breadcrumb.Root
      aria-label="Location"
      class="no-drag flex min-w-0 shrink items-center"
    >
      <Breadcrumb.List class="min-w-0 flex-nowrap gap-px text-foreground">
        <Breadcrumb.Item class="relative shrink-0">
          <Breadcrumb.Link
            class="{CRUMB_BUTTON} gap-[0.4375rem] pl-[0.3125rem]"
          >
            {#snippet child({ props })}
              <button
                {...props}
                type="button"
                title="Switch project"
                aria-haspopup="menu"
                aria-expanded={menu === "project"}
                onclick={() => toggleMenu("project")}
              >
                <ProjectFavicon projectKey={projectGroupKey} {codebaseId} class="size-4" />
                <span class="whitespace-nowrap text-muted-foreground"
                  >{crumbLabel}</span
                >
              </button>
            {/snippet}
          </Breadcrumb.Link>
          {#if menu === "project"}
            <div class="absolute top-[1.875rem] left-0 z-[8] pt-1.5">
              <div
                class="menu-surface w-[min(18.25rem,calc(100vw-2rem))] p-[0.3125rem] text-chrome-dense"
              >
                <div class={MENU_HEADING}>Projects</div>
                {#each sidebarStore.projectSummaries as summary (summary.project.key)}
                  {@const note = projectNote(summary.waiting, summary.failed)}
                  <button
                    type="button"
                    class={MENU_ROW}
                    onclick={() =>
                      pickProject(summary.leadTaskKey, summary.project.key)}
                  >
                    <ProjectFavicon
                      projectKey={summary.project.key}
                      class="size-[1.125rem]"
                    />
                    <span
                      class="{MENU_LABEL} {summary.project.key === projectGroupKey
                        ? 'font-medium'
                        : ''}">{summary.project.label}</span
                    >
                    {#if note}
                      <span
                        class="shrink-0 text-xs font-medium"
                        style:color={note.tone === "primary"
                          ? "var(--solus-status-permission)"
                          : "var(--solus-status-error)"}>{note.text}</span
                      >
                    {/if}
                    <span
                      class="shrink-0 text-xs text-muted-foreground opacity-50 tabular-nums"
                      >{summary.count}</span
                    >
                  </button>
                {/each}
                <div
                  class="mx-[0.5625rem] my-[0.3125rem] h-px bg-[color-mix(in_oklch,var(--foreground)_10%,transparent)]"
                ></div>
                <button
                  type="button"
                  class="{MENU_ROW} h-8 text-muted-foreground hover:text-foreground"
                  onclick={() => {
                    menu = null;
                    window.dispatchEvent(
                      // No tab to name on a draft: the flow then opens the
                      // project as a draft, which re-aims this pane's own.
                      new CustomEvent("solus:open-project", {
                        detail: { tabId: draft ? undefined : tabId },
                      }),
                    );
                  }}
                >
                  <FolderOpenIcon size={14} class="shrink-0" />
                  <span class="flex-1">Open project…</span>
                </button>
              </div>
            </div>
          {/if}
        </Breadcrumb.Item>

        <Breadcrumb.Separator
          class="shrink-0 px-[0.1875rem] text-muted-foreground opacity-30"
          >/</Breadcrumb.Separator
        >

        {#if leafLabels.task}
          <Breadcrumb.Item
            class="relative min-w-0 max-w-[clamp(6rem,16cqw,12rem)] shrink"
          >
            <Breadcrumb.Link class="{CRUMB_BUTTON} max-w-full">
              {#snippet child({ props })}
                <button
                  {...props}
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={menu === "task"}
                  title={leafLabels.task}
                  onclick={toggleTaskPicker}
                  oncontextmenu={(event) =>
                    task && openRowContextMenu(event, task)}
                >
                  <span
                    class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-muted-foreground"
                    >{leafLabels.task}</span
                  >
                  {#if taskSyncOps.length}
                    <span
                      class="ml-1 size-1.5 shrink-0 rounded-full {taskSyncFailed
                        ? 'bg-red-500'
                        : 'bg-amber-500'}"
                      title={taskSyncFailed
                        ? "Some issue updates failed to sync"
                        : `${taskSyncOps.length} issue update${taskSyncOps.length === 1 ? "" : "s"} waiting to sync`}
                      aria-label="Issue updates waiting to sync"
                    ></span>
                  {/if}
                </button>
              {/snippet}
            </Breadcrumb.Link>
            {#if menu === "task"}
              <div class="absolute top-[1.875rem] left-0 z-[8] pt-1.5">
                <div
                  class="menu-surface w-[min(19.75rem,calc(100vw-2rem))] overflow-hidden p-0 text-chrome-dense"
                >
                  <Command.Root shouldFilter={false}>
                    <MenuSearch
                      bind:value={taskQuery}
                      placeholder="Search sessions in {projectLabel}"
                    />
                    <Command.List
                      class="max-h-[min(24rem,calc(100vh-8rem))] overflow-y-auto p-[0.3125rem]"
                    >
                      {#if filteredTasksInProject.length === 0}
                        <div
                          class="px-3 py-6 text-center text-xs text-muted-foreground"
                        >
                          No sessions match
                        </div>
                      {/if}

                      {#if taskGroups.open.length > 0}
                        <Command.Group>
                          <div
                            class="mb-1 flex h-[1.625rem] items-center gap-1.5 px-[0.5625rem] text-chrome-shelf font-medium tracking-[0.08em] whitespace-nowrap text-muted-foreground uppercase"
                          >
                            <span>Open</span>
                            <span class="tabular-nums opacity-50"
                              >{taskGroups.open.length}</span
                            >
                          </div>
                          {#each taskGroups.open as item (item.id)}
                            {@render taskRow(item)}
                          {/each}
                        </Command.Group>
                      {/if}

                      {#if taskGroups.completed.length > 0}
                        <Command.Group>
                          <Command.Item
                            value="completed tasks section"
                            class="{completedVisible
                              ? 'mb-1'
                              : ''} h-[1.625rem] gap-1.5 rounded-md px-[0.5625rem] text-chrome-shelf font-medium tracking-[0.08em] whitespace-nowrap text-muted-foreground uppercase"
                            aria-expanded={completedVisible}
                            onSelect={() =>
                              (completedOverride = {
                                query: taskQuery,
                                expanded: !completedVisible,
                              })}
                          >
                            <span>Completed</span>
                            <span class="tabular-nums opacity-50"
                              >{taskGroups.completed.length}</span
                            >
                            <CaretDownIcon
                              size={11}
                              weight="bold"
                              class="ml-auto shrink-0 transition-transform duration-150 {completedVisible
                                ? ''
                                : '-rotate-90'}"
                            />
                          </Command.Item>
                          {#if completedVisible}
                            {#each taskGroups.completed as item (item.id)}
                              {@render taskRow(item)}
                            {/each}
                          {/if}
                        </Command.Group>
                      {/if}

                      <div
                        class="mx-[0.5625rem] my-[0.3125rem] h-px bg-[color-mix(in_oklch,var(--foreground)_10%,transparent)]"
                      ></div>
                      <Command.Item
                        value="new session create"
                        class="{MENU_ROW} h-8 text-chrome-dense text-muted-foreground hover:text-foreground"
                        onSelect={newFreshSession}
                      >
                        <PlusIcon size={14} class="shrink-0" />
                        <span class="flex-1">New session</span>
                        <span class="text-xs opacity-60"
                          >{comboHint("global.new-session")}</span
                        >
                      </Command.Item>
                    </Command.List>
                  </Command.Root>
                </div>
              </div>
            {/if}
          </Breadcrumb.Item>

          <Breadcrumb.Separator
            class="shrink-0 px-[0.1875rem] text-muted-foreground opacity-30"
            >/</Breadcrumb.Separator
          >
        {/if}

        <Breadcrumb.Item
          class="relative min-w-0 shrink {renamingTabId === tabId
            ? 'w-[min(20rem,42vw)]'
            : 'max-w-[clamp(9rem,28cqw,20rem)]'}"
        >
          {#if renamingTabId === tabId}
            <span class="flex h-[1.875rem] w-full items-center">
              <SessionNameInput
                value={current?.label ?? leafLabels.session}
                variant="band"
                class="font-medium"
                onCommit={(next) => {
                  void session.metadata.renameTab(tabId, next);
                  renamingTabId = null;
                  requestInputFocus();
                }}
                onCancel={() => {
                  renamingTabId = null;
                  requestInputFocus();
                }}
              />
            </span>
          {:else}
            <Breadcrumb.Link class="{CRUMB_BUTTON} max-w-full gap-[0.4375rem]">
              {#snippet child({ props })}
                <button
                  {...props}
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={menu === "session"}
                  title={leafLabels.session}
                  onclick={() => toggleMenu("session")}
                  ondblclick={() => {
                    if (!canDrive) return;
                    // Rename where the name is. The two clicks underneath have
                    // already toggled the menu open and shut; drop it anyway
                    // so the field never renders behind it.
                    menu = null;
                    renamingTabId = tabId;
                  }}
                  oncontextmenu={(event) =>
                    current && openChildContextMenu(event, current)}
                >
                  <span
                    class="min-w-0 overflow-hidden font-medium text-ellipsis whitespace-nowrap"
                    >{leafLabels.session}</span
                  >
                  {#if statusIcon}
                    <span
                      class="flex size-[0.8125rem] shrink-0 items-center justify-center"
                      style:color={statusIcon.kind === "dot" && statusIcon.mark === "offline" ? statusIcon.color : currentStatusColor ?? statusIcon.color}
                      role="img"
                      aria-label={statusNote(currentStatus, currentNeeds)?.text}
                      title={statusNote(currentStatus, currentNeeds)?.text}
                    >
                      {#if statusIcon.kind === "dot"}
                        <DotMatrix mark={statusIcon.mark} />
                      {:else}
                        {@const StatusIcon = statusIcon.component}
                        <StatusIcon size={14} />
                      {/if}
                    </span>
                  {/if}
                </button>
              {/snippet}
            </Breadcrumb.Link>
          {/if}
          {#if menu === "session"}
            <div class="absolute top-[1.875rem] left-0 z-[8] pt-1.5">
              <div
                class="menu-surface w-[min(18rem,calc(100vw-2rem))] p-[0.3125rem] text-chrome-dense"
              >
                {#each sessions as child (child.sessionId ?? child.tabId)}
                  {@const status =
                    child.tabId === tabId
                      ? null
                      : sidebarStatusFor(child.attention)}
                  {@const note = status ? statusNote(status) : null}
                  <div class="group/row relative">
                    <button
                      type="button"
                      class={MENU_ROW_CLOSABLE}
                      onclick={() => selectSession(child)}
                      oncontextmenu={(event) =>
                        openChildContextMenu(event, child)}
                    >
                      <span
                        class="{MENU_LABEL} {child.tabId === tabId
                          ? 'font-medium'
                          : ''}">{child.label}</span
                      >
                      {#if status === "running" || status === "starting"}
                        {@const dot = liveDotMark(child.attention, sidebarStore.liveFactsOf(child, child.attention))}
                        <span
                          class="{ROW_STATUS} {dot === 'offline' ? 'text-muted-foreground' : 'text-(--solus-status-working)'}"
                          role="img"
                          aria-label={note?.text}
                          title={note?.text}
                        >
                          <DotMatrix mark={dot ?? "working"} />
                        </span>
                      {:else if note}
                        <span class={ROW_STATUS} style:color={note.color}
                          >{note.text}</span
                        >
                      {/if}
                    </button>
                    {#if child.tabId}
                      <button
                        type="button"
                        class={ROW_CLOSE}
                        title="Close session"
                        aria-label="Close {child.label}"
                        onclick={() => closeSession(child.tabId!)}
                      >
                        <XIcon size={14} weight="bold" />
                      </button>
                    {/if}
                  </div>
                {/each}
                {#if canStartSessions}
                <div
                  class="mx-[0.5625rem] my-[0.3125rem] h-px bg-[color-mix(in_oklch,var(--foreground)_10%,transparent)]"
                ></div>
                <button
                  type="button"
                  class="{MENU_ROW} h-8 text-muted-foreground hover:text-foreground"
                  onclick={newSession}
                >
                  <PlusIcon size={14} class="shrink-0" />
                  <span class="flex-1">New session</span>
                  <span class="text-xs opacity-60"
                    >{comboHint("global.new-session-in-task")}</span
                  >
                </button>
                {/if}
              </div>
            </div>
          {/if}
        </Breadcrumb.Item>
      </Breadcrumb.List>
    </Breadcrumb.Root>

    <span class="min-w-4 flex-1 self-stretch" aria-hidden="true"></span>

    {#if bandSession?.id}
      <SessionPresence
        serverId={session.serverIdFor(tabId)}
        sessionId={bandSession.id}
        title={bandSessionName}
        class="mx-1"
      />
      <ShareButton
        serverId={session.serverIdFor(tabId)}
        resource={{ kind: "session", id: bandSession.id }}
        title={bandSessionName}
        labelled
        class="{BAND_SHARE} mr-2 @max-[36rem]:hidden"
      />
    {/if}

    {#if showNewSessionAction && canStartSessions}
      <button
        type="button"
        class={PAGE_SOFT_ICON_BTN}
        title="New session"
        aria-label="New session"
        onclick={newFreshSession}
      >
        <PlusIcon size={15} strokeWidth={1.5} />
      </button>
    {/if}

    {#if showProjectPanelAction && !isProjectPanelOpen}
      <button
        type="button"
        class="{PAGE_SOFT_ICON_BTN} ml-1.5"
        title="Expand project panel"
        aria-label="Expand project panel"
        onclick={toggleProjectPanel}
      >
        <SidebarSimpleIcon size={15} strokeWidth={1.5} mirrored />
      </button>
    {/if}

    {#if onClose}
      <button
        type="button"
        class={BAND_ACTION}
        title={closeLabel}
        aria-label={closeLabel}
        onclick={onClose}
      >
        <XIcon size={16} />
      </button>
    {/if}
  </div>

  {#if contextMenu?.kind === "session"}
    {@const menuChild = contextMenu.child}
    {@const menuAt = { x: contextMenu.x, y: contextMenu.y }}
    {@const menuSessionRow = menuChild.tabId
      ? sidebarStore.rowForTab(menuChild.tabId)
      : null}
    {#await import("../session/SessionContextMenu.svelte") then { default: SessionContextMenu }}
      <SessionContextMenu
        x={menuAt.x}
        y={menuAt.y}
        tabId={menuChild.tabId ?? null}
        sessionId={menuChild.sessionId ?? null}
        showSplit
        onStartRename={(target) => {
          // The leaf is the only session the band draws, so only it can turn into
          // a field. Renaming any other session picked from the dropdown keeps the
          // dialog — there is no in-place row for it once the menu has closed.
          if (target === tabId) renamingTabId = target;
          else session.ui.sessionRename = { tabId: target };
        }}
        rowActions={{
          onStop:
            menuChild.tabId && (menuChild.attention === "running" || menuChild.attention === "starting")
              ? () => session.controls.interruptTabSession(menuChild.tabId!)
              : undefined,
          done: menuSessionRow?.status === "done",
          onToggleDone: menuSessionRow
            ? () => void completeTask(menuSessionRow)
            : undefined,
        }}
        onClose={() => (contextMenu = null)}
      />
    {/await}
  {/if}
{/if}

<style>
  .crumb-band {
    animation: crumb-enter 0.18s ease-out;
  }

  :global(html.is-mac-workspace) .crumb-band:not(.crumb-band--inline) {
    top: 0;
    height: var(--solus-titlebar-height);
  }

  @keyframes crumb-enter {
    from {
      opacity: 0;
      transform: translateY(-0.25rem);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .crumb-band {
      animation: none;
    }
  }
</style>
