<script lang="ts">
  import { tick, untrack, type Snippet } from "svelte";
  import {
    projectsStore,
    getWorkspaceContext,
    getPullRequestsContext,
    getSettingsContext,
    type ProjectPanelSectionId,
    getSessionEnvironmentStore,
    hosts,
  } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { isProjectRailOpen, projectRailWidth } from "./lib/rail-width";
  import {
    SIDEBAR_MAX_WIDTH,
    SIDEBAR_MIN_WIDTH,
  } from "../layout/lib/workspace-body";
  import { gitActionsFor } from "../../lib/git-actions.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import {
    RefreshCw as ArrowsClockwiseIcon,
    Check as CheckIcon,
    PanelLeft as SidebarSimpleIcon,
    SlidersHorizontal as CustomizeIcon,
    CircleAlert as WarningCircleIcon,
  } from "@lucide/svelte";
  import SidePanel from "../layout/SidePanel.svelte";
  import PanelSection from "./PanelSection.svelte";
  import AddRepositoryButton from "./AddRepositoryButton.svelte";
  import GoalSection from "./GoalSection.svelte";
  import AgentsSection from "./AgentsSection.svelte";
  import { getClientShellContext } from "../../contexts/app/client-shell.svelte";
  import ProjectBookmarks from "./ProjectBookmarks.svelte";
  import RunningServers from "./RunningServers.svelte";
  import ServerUrlsEditor from "./ServerUrlsEditor.svelte";
  import { runningServerFolderPaths } from "@solus/client-core/running-servers";
  import { runningServers } from "../../contexts/running-servers/running-servers.store.svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { repositorySetupStore } from "../../contexts/git/repository-setup.store.svelte";
  import EnvironmentSection from "./EnvironmentSection.svelte";
  import GitCard from "./GitCard.svelte";
  import WebhooksSection from "./WebhooksSection.svelte";
  import ProjectPanelItemsMenu from "./ProjectPanelItemsMenu.svelte";
  import {
    allPanelItemsHidden,
    isSectionShown,
    pointAnchor,
    type PanelMenuAnchor,
  } from "./lib/panel-items";
  import { webhooksStore } from "../../contexts/webhooks/webhooks.store.svelte";
  import {
    projectIdOf,
    isDispatch,
    projectHome,
    projectRoot,
  } from "../../contexts/workspace/run-location";
  import { hasSessionStarted } from "../../lib/sessionUtils";
  import {
    memberFoldersOn,
    gitCardRepositories,
    gitCardView,
  } from "./lib/git-repositories";
  import { useDraftRepositoryReads, useTaskFolderRead } from "./lib/git-repository-reads.svelte";
  import { isUnconfiguredCwd } from "./lib/project-cwd";
  import { getOuterScrollbarContext } from "../layout/lib/outer-scrollbar.context";
  import { comboHint } from "../../lib/keybindings/manifest";
  import * as TooltipUI from "../ui/tooltip";
  import { Button } from "../ui/button";

  interface Props {
    sourceId: string;
    isSplit?: boolean;
    containerWidth: number;
    workspaceWidth: number;
    soleViewWorkspaceWidth?: number;
    minimized?: boolean;
    revealed?: boolean;
    active?: boolean;
    backdrop?: Snippet;
    onCollapse: () => void;
  }
  let {
    sourceId,
    isSplit = false,
    containerWidth,
    workspaceWidth,
    soleViewWorkspaceWidth,
    minimized = false,
    revealed = false,
    active = true,
    backdrop,
    onCollapse,
  }: Props = $props();

  const session = getWorkspaceContext();
  const shell = getClientShellContext();
  const pullRequests = getPullRequestsContext();
  const settings = getSettingsContext();
  const environmentStore = getSessionEnvironmentStore();
  const outerScrollbar = getOuterScrollbarContext();
  let sectionsElement = $state<HTMLDivElement | null>(null);
  let panelHeight = $state(0);
  const initialRowCount = $derived(panelHeight <= 800 ? 3 : 5);

  $effect(() => {
    const element = sectionsElement;
    if (!outerScrollbar || !element) return;
    return untrack(() => outerScrollbar.register(element));
  });

  const preferOpen = $derived(
    isSplit ? settings.splitProjectPanelOpen : settings.projectPanelOpen,
  );
  const collapsedSections = $derived(
    isSplit
      ? settings.splitProjectPanelCollapsed
      : settings.projectPanelCollapsed,
  );
  const preferredWidth = $derived(
    isSplit ? settings.splitProjectPanelWidth : settings.projectPanelWidth,
  );
  let dragWidth = $state<number | null>(null);
  const panelWidth = $derived(
    projectRailWidth(
      workspaceWidth,
      containerWidth,
      dragWidth ?? preferredWidth,
    ),
  );
  let resizeCleanup: (() => void) | null = null;

  function startResize(event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    resizeCleanup?.();

    const startX = event.clientX;
    const startWidth = panelWidth;
    dragWidth = startWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (moveEvent: PointerEvent) => {
      dragWidth = startWidth - (moveEvent.clientX - startX);
    };
    const finish = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");

      const width = dragWidth;
      dragWidth = null;
      resizeCleanup = null;
      if (width === null) return;
      settings.setLayout(
        isSplit ? "splitProjectPanelWidth" : "projectPanelWidth",
        projectRailWidth(workspaceWidth, containerWidth, width),
      );
    };

    resizeCleanup = finish;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  $effect(() => () => resizeCleanup?.());

  const open = $derived(
    isProjectRailOpen(preferOpen, containerWidth, minimized, revealed, soleViewWorkspaceWidth),
  );

  const panelSession = $derived(session.sessionFor(sourceId));
  const panelRun = $derived(session.runFor(sourceId));
  const panelEnvironment = $derived(environmentStore.environmentFor(panelRun));

  let handledSectionReveal = untrack(() => session.panelSectionReveal?.seq ?? 0);
  $effect(() => {
    const reveal = session.panelSectionReveal;
    if (!reveal || reveal.seq === handledSectionReveal || reveal.tabId !== sourceId || !open) return;
    handledSectionReveal = reveal.seq;
    const element = sectionsElement;
    void tick().then(() => {
      element
        ?.querySelector(`[data-panel-section="${reveal.section}"]`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  });

  const hiddenItems = $derived(settings.projectPanelHiddenItems);
  const serversShown = $derived(isSectionShown(hiddenItems, "servers"));
  const serverHostId = $derived(
    serverConnections.serverIdForApi(session.apiFor(sourceId)),
  );
  const gitShown = $derived(isSectionShown(hiddenItems, "git"));
  const goalShown = $derived(isSectionShown(hiddenItems, "goal"));
  const webhooksShown = $derived(isSectionShown(hiddenItems, "webhooks"));

  $effect(() => {
    if (webhooksShown) return untrack(() => webhooksStore.watch());
  });
  const bookmarkProject = $derived(projectIdOf(panelRun));
  const projectPath = $derived(projectRoot(panelRun));
  const projectServerId = $derived(projectHome(panelRun)?.serverId);
  const projectWebhooks = $derived(
    projectPath && projectServerId
      ? webhooksStore.rowsForProject(projectServerId, projectPath)
      : [],
  );

  const gitCtx = $derived(panelEnvironment.checkout);
  const gitCwd = $derived(panelEnvironment.cwd);
  const hasStarted = $derived(
    !!panelSession && hasSessionStarted(panelSession),
  );
  const serverCheckoutPaths = $derived(
    runningServerFolderPaths(panelEnvironment.cwd, panelSession?.sessionFolders),
  );
  const serverStore = $derived(runningServers.forHost(serverHostId));
  const canShowServers = $derived(serversShown && active && open && hosts.get(serverHostId).me.may("host.use"));
  const serverRows = $derived(canShowServers
    ? serverStore.rowsForScope({ checkoutPaths: serverCheckoutPaths, sessionId: panelSession?.id })
    : null);
  let otherServersSourceId = $state<string | null>(null);
  const isShowingOtherServers = $derived(otherServersSourceId === sourceId && !!serverRows?.otherRows.length);
  const visibleServerRows = $derived(isShowingOtherServers ? serverRows?.otherRows : serverRows?.sessionRows);
  $effect(() => {
    if (canShowServers) return serverStore.retainCheckouts(serverCheckoutPaths);
  });
  const draftProjectId = $derived(
    !hasStarted ? projectIdOf(panelRun) : null,
  );
  useDraftRepositoryReads({
    get active() {
      return active && open && gitShown;
    },
    get projectId() {
      return draftProjectId;
    },
    projects: projectsStore,
  });
  const taskFolder = useTaskFolderRead({
    get active() {
      return active && open && gitShown && hasStarted;
    },
    get path() {
      return gitCwd;
    },
    get foldersKey() {
      return (panelSession?.sessionFolders ?? []).map((folder) => folder.path).join("\n");
    },
    read: (root) => session.apiFor(sourceId).taskFolderOf(root),
  });
  const gitRepositories = $derived(
    gitShown && gitCwd
      ? gitCardRepositories({
          working: {
            path: gitCwd,
            repositoryPath: panelEnvironment.repoRoot,
            projectPath: isDispatch(panelRun)
              ? (panelEnvironment.repoRoot ?? gitCwd)
              : projectRoot(panelRun),
          },
          sessionFolders:
            hasStarted && panelSession ? panelSession.sessionFolders : null,
          members: draftProjectId
            ? memberFoldersOn(
                projectsStore.membersOf(draftProjectId),
                serverHostId,
              )
            : [],
          taskFolder: taskFolder.current,
        })
      : [],
  );
  const gitCard = $derived(
    gitCardView({
      hiddenItems,
      rows: gitRepositories,
      hasCheckout: !!gitCtx,
      hasStarted,
      canSetUp: !isUnconfiguredCwd(gitCwd),
    }),
  );

  const focused = $derived(
    active &&
      (panelSession
        ? (session.focusedChatTabId ?? session.activeTabId) === sourceId
        : !isSplit),
  );

  useKeybinding(
    "orb.sync",
    () => {
      if (gitCtx)
        void gitActionsFor(
          sourceId,
          session,
          environmentStore,
          pullRequests.projects,
        ).sync();
    },
    { enabled: () => focused },
  );
  useKeybinding(
    "orb.commit-push",
    () => {
      if (gitCtx)
        void gitActionsFor(
          sourceId,
          session,
          environmentStore,
          pullRequests.projects,
        ).run("commit_push");
    },
    { enabled: () => focused },
  );

  function toggleSection(id: ProjectPanelSectionId) {
    collapsedSections[id] = !collapsedSections[id];
    settings.setLayout(
      isSplit ? "splitProjectPanelCollapsed" : "projectPanelCollapsed",
      collapsedSections,
    );
  }

  type RefreshState = "idle" | "spinning" | "success" | "error";
  let refreshState = $state<RefreshState>("idle");
  let refreshResetTimer: ReturnType<typeof setTimeout> | null = null;
  async function refreshGit(e: MouseEvent) {
    e.stopPropagation();
    requestInputFocus();
    if (refreshState === "spinning") return;
    if (refreshResetTimer) {
      clearTimeout(refreshResetTimer);
      refreshResetTimer = null;
    }
    refreshState = "spinning";
    if (gitCwd && gitCwd !== "~")
      void repositorySetupStore.refresh(
        session.apiFor(sourceId),
        serverHostId,
        gitCwd,
      );
    const [result] = await Promise.all([
      environmentStore.refreshEnvironment(session, {
        sourceId,
        cwd: gitCwd ?? undefined,
        level: "full",
      }),
      new Promise((resolve) => setTimeout(resolve, 600)),
    ]);
    refreshState = result.ok ? "success" : "error";
    if (!result.ok)
      toasts.error(result.error ?? "Couldn't refresh the Git environment.");
    refreshResetTimer = setTimeout(() => {
      refreshState = "idle";
      refreshResetTimer = null;
    }, 1400);
  }

  let itemsMenuOpen = $state(false);
  let serverUrlsOpen = $state(false);
  let itemsMenuAnchor = $state<PanelMenuAnchor | null>(null);
  let customizeButton = $state<HTMLButtonElement | null>(null);

  function openItemsMenuAt(event: MouseEvent) {
    if (
      event.target instanceof Element &&
      event.target.closest("input, textarea, [contenteditable]")
    )
      return;
    event.preventDefault();
    itemsMenuAnchor = pointAnchor(event.clientX, event.clientY);
    itemsMenuOpen = true;
  }

  function openItemsMenuFromKeyboard(event: KeyboardEvent) {
    if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey))
      return;
    if (
      event.target instanceof Element &&
      event.target.closest("input, textarea, [contenteditable]")
    )
      return;
    event.preventDefault();
    itemsMenuAnchor =
      event.target instanceof HTMLElement ? event.target : customizeButton;
    itemsMenuOpen = true;
  }

  function toggleItemsMenu() {
    if (itemsMenuOpen) {
      itemsMenuOpen = false;
      return;
    }
    itemsMenuAnchor = customizeButton;
    itemsMenuOpen = true;
  }

  function showAllItems() {
    settings.setPersonal("projectPanelHiddenItems", []);
    requestInputFocus();
  }

  function openFiles() {
    if (!gitCwd) return;
    session.openFiles(sourceId);
    requestInputFocus();
  }
</script>

{#snippet gitHeaderExtra()}
  <span class="header-extra"><AddRepositoryButton {sourceId} /></span>
{/snippet}

{#snippet environmentHeaderExtra()}
  <span class="header-extra">
    <button
      class="tiny-icon"
      class:is-success={refreshState === "success"}
      class:is-error={refreshState === "error"}
      type="button"
      aria-label={refreshState === "success"
        ? "Git status refreshed"
        : refreshState === "error"
          ? "Git status refresh failed"
          : "Refresh git status"}
      onclick={refreshGit}
    >
      {#if refreshState === "success"}
        <span class="refresh-icon refresh-result"
          ><CheckIcon size={12} weight="bold" /></span
        >
      {:else if refreshState === "error"}
        <span class="refresh-icon refresh-result"
          ><WarningCircleIcon size={12} weight="bold" /></span
        >
      {:else}
        <span class="refresh-icon" class:spinning={refreshState === "spinning"}>
          <ArrowsClockwiseIcon size={12} />
        </span>
      {/if}
    </button>
    <button
      bind:this={customizeButton}
      class="tiny-icon"
      type="button"
      aria-label="Choose what the panel shows"
      title="Choose what the panel shows"
      aria-haspopup="dialog"
      aria-expanded={itemsMenuOpen}
      onclick={toggleItemsMenu}
    >
      <CustomizeIcon size={12} />
    </button>
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
          <button
            {...tooltipProps}
            class="tiny-icon"
            type="button"
            aria-label="Collapse project panel"
            onclick={onCollapse}
          >
            <SidebarSimpleIcon size={12} mirrored />
          </button>
        {/snippet}
      </TooltipUI.Trigger>
      <TooltipUI.Content
        value={`Collapse project panel (${comboHint("global.toggle-project-panel")})`}
      />
    </TooltipUI.Root>
  </span>
{/snippet}

<SidePanel
  side="right"
  region="project-panel"
  {open}
  flush
  width={panelWidth}
  minWidth={SIDEBAR_MIN_WIDTH}
  maxWidth={SIDEBAR_MAX_WIDTH}
  isResizing={dragWidth !== null}
  background="var(--solus-container-bg)"
  {backdrop}
>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={sectionsElement}
    bind:clientHeight={panelHeight}
    class="project-sections"
    class:outer-scroll-source={!!outerScrollbar}
    role="region"
    aria-label="Project panel"
    oncontextmenu={openItemsMenuAt}
    onkeydown={openItemsMenuFromKeyboard}
  >
    {#if isSectionShown(hiddenItems, "environment")}
      <PanelSection
        title="Environment"
        titlebar
        collapsed={collapsedSections.environment}
        onToggle={() => toggleSection("environment")}
        headerExtra={environmentHeaderExtra}
        onResizePointerDown={startResize}
      >
        <EnvironmentSection
          {sourceId}
          active={active && open}
          onOpenFiles={openFiles}
          {hiddenItems}
        />
      </PanelSection>
    {:else}
      <div
        class="workspace-titlebar flex min-h-6 shrink-0 items-center justify-end px-1.5"
      >
        {@render environmentHeaderExtra()}
      </div>
    {/if}
    {#if allPanelItemsHidden(hiddenItems, shell.supportsNativeSettings)}
      <div
        class="flex flex-col items-start gap-2 px-1.5 text-(--solus-text-tertiary)"
      >
        <p class="m-0">The panel shows no sections.</p>
        <span class="flex gap-1.5">
          <Button size="sm" variant="secondary" onclick={showAllItems}
            >Show all</Button
          >
          <Button size="sm" variant="ghost" onclick={toggleItemsMenu}
            >Choose…</Button
          >
        </span>
      </div>
    {/if}
    {#if gitCard.isShown}
      <PanelSection
        title="Git"
        collapsed={collapsedSections.git}
        onToggle={() => toggleSection("git")}
        headerDetail={gitCard.hiddenRepositoryName ?? undefined}
        headerExtra={gitHeaderExtra}
        onResizePointerDown={startResize}
      >
        <GitCard
          {sourceId}
          active={active && open}
          {hiddenItems}
          rows={gitRepositories}
          card={gitCard}
        />
      </PanelSection>
    {/if}
    {#if active && open && bookmarkProject && hosts.get(serverHostId).me.may("host.use")}
      {#key bookmarkProject}
        <ProjectBookmarks serverId={serverHostId} projectId={bookmarkProject} projectRoot={projectPath ?? undefined} />
      {/key}
    {/if}
    {#if visibleServerRows?.length && serverRows}
      {#key isShowingOtherServers}
        <RunningServers
          hostId={serverHostId}
          rows={visibleServerRows}
          otherCheckoutCount={serverRows.otherRows.length}
          isShowingOther={isShowingOtherServers}
          onToggleOther={() => { otherServersSourceId = isShowingOtherServers ? null : sourceId; }}
          {initialRowCount}
          collapsed={collapsedSections.servers}
          onToggle={() => toggleSection("servers")}
          onResizePointerDown={startResize}
        />
      {/key}
    {/if}
    {#if goalShown && panelSession?.goal}
      <GoalSection
        sessionId={panelSession.id}
        collapsed={collapsedSections.goal}
        onToggle={() => toggleSection("goal")}
        onResizePointerDown={startResize}
        {hiddenItems}
      />
    {/if}
    {#if shell.supportsNativeSettings && panelSession && isSectionShown(hiddenItems, "agents")}
      {#key panelSession.id}
        <AgentsSection
          tabId={sourceId}
          sessionId={panelSession.id}
          serverId={session.serverIdFor(sourceId)}
          active={active && open}
          {initialRowCount}
          collapsed={collapsedSections.agents}
          onToggle={() => toggleSection("agents")}
          onResizePointerDown={startResize}
          {hiddenItems}
        />
      {/key}
    {/if}
    {#if webhooksShown && projectWebhooks.length > 0}
      <WebhooksSection
        rows={projectWebhooks}
        collapsed={collapsedSections.webhooks}
        onToggle={() => toggleSection("webhooks")}
        onResizePointerDown={startResize}
      />
    {/if}
  </div>
  <ProjectPanelItemsMenu
    bind:open={itemsMenuOpen}
    anchor={itemsMenuAnchor}
    onShowOtherServers={serverRows?.otherRows.length && !serverRows.sessionRows.length && !isShowingOtherServers
      ? () => {
          otherServersSourceId = sourceId;
          if (collapsedSections.servers) toggleSection("servers");
        }
      : undefined}
    onConfigureServerUrls={serverCheckoutPaths.length > 0
      ? () => {
          serverUrlsOpen = true;
        }
      : undefined}
  />
  {#if serverUrlsOpen && serverCheckoutPaths.length > 0}
    {#key serverHostId}
      <ServerUrlsEditor
        hostId={serverHostId}
        checkoutPaths={serverCheckoutPaths}
        onClose={() => {
          serverUrlsOpen = false;
        }}
      />
    {/key}
  {/if}
</SidePanel>

<style>
  .project-sections {
    --project-icon-blue: oklch(0.62 0.18 252);
    --project-icon-green: oklch(0.65 0.16 148);
    display: flex;
    flex: 1;
    min-height: 0;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.5rem;
    overflow-y: auto;
    overscroll-behavior-y: contain;
    scrollbar-gutter: stable;
    font-size: 0.8125rem;
    line-height: 1.1875rem;
  }
  @media (pointer: coarse) {
    .project-sections {
      font-size: var(--text-workspace-chrome);
    }
  }

  @container (max-width: 17rem) {
    .project-sections {
      gap: 0.375rem;
      padding: 0.375rem;
    }
  }

  .tiny-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: transparent;
    color: var(--solus-text-tertiary);
    cursor: pointer;
    transition:
      color 0.15s ease,
      background-color 0.15s ease;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 0.375rem;
    flex-shrink: 0;
  }

  .tiny-icon:hover {
    color: var(--solus-text-primary);
    background: var(--solus-surface-hover);
  }
  .tiny-icon:active {
    background: color-mix(in srgb, var(--solus-accent) 12%, transparent);
  }

  .tiny-icon:focus-visible {
    outline: none;
    box-shadow: 0 0 0 0.125rem
      color-mix(in srgb, var(--solus-accent) 35%, transparent);
  }

  .header-extra {
    display: inline-flex;
    align-items: center;
    gap: 0.3125rem;
    min-width: 0;
    max-width: 10rem;
  }

  .refresh-icon {
    display: inline-flex;
  }
  @media (prefers-reduced-motion: no-preference) {
    .refresh-icon.spinning {
      animation: refresh-spin 0.6s cubic-bezier(0.5, 0, 0.5, 1) infinite;
    }
  }
  @keyframes refresh-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .tiny-icon.is-success,
  .tiny-icon.is-success:hover {
    color: var(--solus-status-complete);
    background: transparent;
  }
  .tiny-icon.is-error,
  .tiny-icon.is-error:hover {
    color: var(--solus-status-error);
    background: transparent;
  }
  @media (prefers-reduced-motion: no-preference) {
    .refresh-result {
      animation: refresh-pop 0.32s cubic-bezier(0.16, 1, 0.3, 1);
    }
  }
  @keyframes refresh-pop {
    0% {
      transform: scale(0.5);
      opacity: 0;
    }
    60% {
      transform: scale(1.15);
    }
    100% {
      transform: scale(1);
      opacity: 1;
    }
  }
</style>
