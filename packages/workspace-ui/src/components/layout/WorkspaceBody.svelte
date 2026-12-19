<script module lang="ts">
  import type CompanionSurfaceStripComponent from "./CompanionSurfaceStrip.svelte";
  import type UnifiedPickerComponent from "../session/unified-picker/UnifiedPicker.svelte";
  import { afterPaint } from "../../lib/after-paint";
  import { preloadConversationView } from "../conversation/lib/conversation-view-loader";

  let CompanionSurfaceStrip = $state<typeof CompanionSurfaceStripComponent | null>(null);
  void import("./CompanionSurfaceStrip.svelte").then((module) => (CompanionSurfaceStrip = module.default));

  let UnifiedPicker = $state<typeof UnifiedPickerComponent | null>(null);
  let unifiedPickerFailed = $state(false);
  void afterPaint()
    .then(() => import("../session/unified-picker/UnifiedPicker.svelte"))
    .then(
      (module) => (UnifiedPicker = module.default),
      () => (unifiedPickerFailed = true),
    );
  preloadConversationView();
</script>

{#if session.ui.sessionWorkspace}
  {#key session.ui.sessionWorkspace}
    <SessionWorkspaceDialog target={session.ui.sessionWorkspace} onClose={() => session.ui.sessionWorkspace = null} />
  {/key}
{/if}

<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import {
    getWorkspaceContext,
    getClientShellContext,
    getSettingsContext,
    getSessionEnvironmentStore,
  } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import SessionSidebarSkeleton from "../session/SessionSidebarSkeleton.svelte";
  import ProjectPanelSkeleton from "../project-panel/ProjectPanelSkeleton.svelte";
  import PickerShellSkeleton from "../session/unified-picker/PickerShellSkeleton.svelte";
  import SidePanel from "./SidePanel.svelte";
  import SettingsDialog from "../settings/SettingsDialog.svelte";
  import SessionBreadcrumb from "../conversation/SessionBreadcrumb.svelte";
  import FramePanelButton from "./FramePanelButton.svelte";
  import OuterScrollbar from "./OuterScrollbar.svelte";
  import SessionSplitDropZone from "./SessionSplitDropZone.svelte";
  import Pane from "../ui/Pane.svelte";
  import DraftMark from "../session-draft/DraftMark.svelte";
  import { provideDraftMarkSpan } from "../session-draft/lib/draft-mark-span.svelte";
  import SessionWorkspaceDialog from "../session/SessionWorkspaceDialog.svelte";
  import ConversationPool from "../conversation/ConversationPool.svelte";
  import { frameChrome } from "./frame-chrome.store.svelte";
  import type {
    PaneEntry,
    PaneId,
  } from "../../contexts/workspace/routing/location";
  import { activeSurface } from "../../contexts/workspace/routing/location";
  import { ROUTES, surfaceKey } from "../../contexts/workspace/routing/route-registry";
  import { CompanionPanes } from "./lib/companion-panes.svelte";
  import { useArtifactsAutoOpen } from "../session/artifacts/lib/artifacts-auto-open.svelte";
  import { useAppDeployOpen } from "../app/lib/app-deploy-open.svelte";
  import { useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import {
    closeTargetPaneId,
    companionMinimizesProjectPanel,
    COMPANION_PANE_DEFAULT_SIZE,
    COMPANION_PANE_MIN_SIZE,
    isCompanionVisible,
    LIST_PRIMARY_PANE_MIN_SIZE,
    LIST_PRIMARY_PANE_SIZE,
    maximizeTargetPaneId,
    PRIMARY_PANE_MIN_SIZE,
    SIDEBAR_PANE_DEFAULT_SIZE,
    SIDEBAR_PANE_MAX_SIZE,
    SIDEBAR_PANE_MIN_SIZE,
    SIDEBAR_MIN_WIDTH,
    SIDEBAR_MAX_WIDTH,
    isSidebarDrawer,
  } from "./lib/workspace-body";
  import { ComposerDock } from "../input/lib/composer-dock.svelte";
  import { isDarkSkyScene } from "../../lib/sky-scene";
  import { useSkyScene } from "../../lib/sky-scene.svelte";
  import {
    canExpandProjectRail,
    isProjectRailOpen,
    projectRailWidth,
    resolvePrimaryProjectRailContainerWidth,
    toggleProjectRail,
  } from "../project-panel/lib/rail-width";
  import * as Resizable from "../ui/resizable";
  import { provideOuterScrollbarContext } from "./lib/outer-scrollbar.context";

  interface Props {
    active: boolean;
    enableProjectPanel: boolean;
    inputRow: Snippet;
    onAttachFile?: (tabId?: string) => void | Promise<void>;
    onScreenshot?: ((tabId?: string) => void | Promise<void>) | null;
  }
  let {
    active,
    enableProjectPanel,
    inputRow,
    onAttachFile,
    onScreenshot,
  }: Props = $props();

  let hasLoadedSidebar = $state(false);
  const sidebarComponent = afterPaint()
    .then(() => import("../session/SessionSidebar.svelte"))
    .then((module) => {
      hasLoadedSidebar = true;
      return module;
    });
  const projectPanelComponent = afterPaint().then(() => import("../project-panel/ProjectPanel.svelte"));

  const session = getWorkspaceContext();
  const shell = getClientShellContext();
  const settings = getSettingsContext();
  const sidebarSky = useSkyScene(() => settings.skySceneChoice);
  const sidebarSkyScene = $derived(settings.showsSidebarSky ? sidebarSky.current : null);
  const isSidebarSkyDark = $derived(sidebarSkyScene !== null && isDarkSkyScene(sidebarSkyScene));
  const environmentStore = getSessionEnvironmentStore();
  const router = session.router;
  useArtifactsAutoOpen(session, () => settings.autoOpenArtifacts);
  useAppDeployOpen(session);
  const companions = new CompanionPanes(
    () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
  let outerScrollTargets = $state<HTMLElement[]>([]);
  let outerScrollTarget = $state<HTMLElement | null>(null);

  provideOuterScrollbarContext({
    register(element) {
      if (!outerScrollTargets.includes(element))
        outerScrollTargets.push(element);
      outerScrollTarget = element;

      const activate = () => (outerScrollTarget = element);
      element.addEventListener("pointerenter", activate);
      element.addEventListener("focusin", activate);
      element.addEventListener("scroll", activate, { passive: true });

      return () => {
        element.removeEventListener("pointerenter", activate);
        element.removeEventListener("focusin", activate);
        element.removeEventListener("scroll", activate);
        const index = outerScrollTargets.indexOf(element);
        if (index !== -1) outerScrollTargets.splice(index, 1);
        if (outerScrollTarget === element) {
          outerScrollTarget = outerScrollTargets.at(-1) ?? null;
        }
      };
    },
  });
  const leadingPane = $derived(router.leadingPane);
  const leadingRef = $derived(router.destination);
  const poolInLead = $derived(
    leadingRef?.name === "chat" && !leadingRef.params.sessionId,
  );
  const leadingDraft = $derived(
    leadingRef?.name === "draft"
      ? (session.drafts.sessionDrafts.get(leadingRef.params.draftId) ?? null)
      : null,
  );
  let projectRailRevealed = $state(false);
  const isPrimaryProjectPanelOpen = $derived(settings.projectPanelOpen);
  const primarySession = $derived(leadingDraft ? undefined : session.sessionFor(session.activeTabId));
  const offersProjectPanel = $derived(
    enableProjectPanel && !(primarySession && session.cloudTranscripts.hasNoMachine(primarySession)),
  );
  const focusedChatTabId = $derived(
    session.focusedChatTabId ?? session.activeTabId,
  );
  const focusedEnvironment = $derived(
    environmentStore.environmentFor(session.sessionFor(focusedChatTabId)?.run),
  );
  const canShowFocusedDiffPanel = $derived(!!focusedEnvironment.cwd);
  const companionPanes = $derived(
    companions.ids
      .map((paneId) => router.pane(paneId) ?? companions.entry(paneId))
      .filter((pane): pane is PaneEntry => !!pane),
  );
  const companion = $derived(router.companionPane);
  const companionRef = $derived(router.companionSurface);
  const secondaryVisible = $derived(isCompanionVisible(companionRef, session));
  const secondaryMinimizesProjectPanel = $derived(
    secondaryVisible && companionMinimizesProjectPanel(companionRef),
  );
  const primaryReviewOpen = $derived(
    leadingRef?.name === "review" ||
      leadingRef?.name === "prReview",
  );
  const maximizedPaneId = $derived(session.maximizedPaneId);

  const conversationChromeVisible = $derived(
    poolInLead && maximizedPaneId === null,
  );

  let inputDockEl: HTMLElement | undefined = $state();
  const composerDock = new ComposerDock();
  $effect(() => {
    const dock = inputDockEl;
    if (!dock) return;
    return composerDock.observe(dock);
  });
  const locationChromeVisible = $derived(
    (poolInLead || !!leadingDraft) && maximizedPaneId === null,
  );
  let hasMountedProjectRail = $state(false);
  $effect(() => {
    if (offersProjectPanel && locationChromeVisible) hasMountedProjectRail = true;
  });
  const showsProjectRail = $derived(
    offersProjectPanel && (hasMountedProjectRail || locationChromeVisible),
  );
  const showLeadingBand = $derived(
    active && locationChromeVisible && (!!leadingDraft || !!session.activeTabId),
  );
  const bandOffersNewSession = $derived(!leadingDraft);
  const draftMarkSpan = provideDraftMarkSpan();
  let homeSessionMenu = $state<{
    tabId: string;
    x: number;
    y: number;
  } | null>(null);

  $effect(() => {
    if (!showLeadingBand) homeSessionMenu = null;
  });
  let secondaryPaneEl: HTMLDivElement | null = $state(null);
  let secondaryPane: ReturnType<typeof Resizable.Pane> | undefined = $state();
  let sidebarPane: ReturnType<typeof Resizable.Pane> | undefined = $state();
  let workspaceBodyWidth = $state(0);
  let workspaceColumnWidth = $state(0);
  let conversationSplitWidth = $state(0);
  let conversationSplitEl: HTMLDivElement | null = $state(null);
  let isResizingSecondary = $state(false);

  const workspaceWidth = $derived(
    workspaceBodyWidth ||
      window.innerWidth,
  );

  let sidebarOpen = $state(settings.sidebarOpen);
  const sidebarIsDrawer = $derived(isSidebarDrawer(workspaceWidth));
  const drawerPlaceKey = $derived(
    `${session.activeTabId}|${leadingRef ? surfaceKey(leadingRef) : ""}`,
  );
  let drawerOpenedAt = $state<string | null>(null);
  const isDrawerOpen = $derived(sidebarIsDrawer && drawerOpenedAt === drawerPlaceKey);
  const sidebarShowsList = $derived(sidebarIsDrawer ? isDrawerOpen : sidebarOpen);
  let isResizingSidebar = $state(false);
  let sidebarClosedForOverlay = $state(false);
  let sidebarSnapForOverlay = $state(false);
  let sidebarSnapTimer: ReturnType<typeof setTimeout> | undefined;

  function snapSidebarForOverlay(moveSidebar: () => void) {
    sidebarSnapForOverlay = true;
    moveSidebar();
    if (sidebarSnapTimer) clearTimeout(sidebarSnapTimer);
    sidebarSnapTimer = setTimeout(() => (sidebarSnapForOverlay = false), 100);
  }
  $effect(() => () => clearTimeout(sidebarSnapTimer));


  function openSidebar() {
    sidebarOpen = true;
    if (!sidebarIsDrawer) sidebarPane?.expand();
  }

  function closeSidebar() {
    sidebarOpen = false;
    sidebarPane?.collapse();
    requestInputFocus();
  }

  function toggleSidebar() {
    if (sidebarIsDrawer) {
      drawerOpenedAt = isDrawerOpen ? null : drawerPlaceKey;
      if (!isDrawerOpen) requestInputFocus();
      return;
    }
    sidebarClosedForOverlay = false;
    if (!sidebarOpen) {
      openSidebar();
    } else {
      closeSidebar();
    }
    settings.setLayout("sidebarOpen", sidebarOpen);
  }

  function toggleProjectPanel() {
    const { open, revealed } = toggleProjectRail(
      isPrimaryProjectPanelOpen,
      projectRailContainerWidth,
      projectRailRevealed,
      projectRailSoleViewWidth,
    );
    projectRailRevealed = revealed;
    settings.setLayout("projectPanelOpen", open);
    if (!open) requestInputFocus();
  }

  let handledPanelReveal = untrack(() => session.panelSectionReveal?.seq ?? 0);
  $effect(() => {
    const reveal = session.panelSectionReveal;
    if (!reveal || reveal.seq === handledPanelReveal) return;
    handledPanelReveal = reveal.seq;
    if (!active || reveal.tabId === session.chatSurfaceTabId) return;
    untrack(() => {
      const shown = isProjectRailOpen(
        isPrimaryProjectPanelOpen,
        projectRailContainerWidth,
        false,
        projectRailRevealed,
        projectRailSoleViewWidth,
      );
      if (!shown) toggleProjectPanel();
    });
  });

  frameChrome.toggleSidebar = toggleSidebar;
  frameChrome.toggleProjectPanelFromFrame = () => toggleProjectPanel();
  $effect(() => {
    frameChrome.sidebarOpen = active ? sidebarShowsList : true;
    frameChrome.projectPanelOpen = active && offersProjectPanel
      ? !canExpandProjectRail(
          isPrimaryProjectPanelOpen,
          projectRailContainerWidth,
          projectRailRevealed,
          projectRailSoleViewWidth,
        )
      : true;
  });

  useKeybinding("global.toggle-sidebar", () => toggleSidebar(), {
    enabled: () => active,
  });
  const maximizePaneId = $derived(
    maximizeTargetPaneId(
      companion ? [companion.id] : [],
      router.focusedPaneId,
      session.maximizedPaneId,
    ),
  );
  useKeybinding(
    "pane.maximize",
    () => {
      if (!maximizePaneId) return;
      session.maximizedPaneId =
        session.maximizedPaneId === maximizePaneId ? null : maximizePaneId;
    },
    { enabled: () => active && !!maximizePaneId },
  );
  const closePaneId = $derived(
    closeTargetPaneId(companion ? [companion] : [], router.focusedPaneId),
  );
  useKeybinding(
    "pane.close",
    () => {
      if (!closePaneId) return;
      router.hideCompanion();
      requestInputFocus();
    },
    {
      enabled: () =>
        active &&
        !!closePaneId &&
        !!document.activeElement?.closest(".secondary-pane-wrap"),
    },
  );
  useKeybinding("global.toggle-project-panel", () => toggleProjectPanel(), {
    enabled: () =>
      active &&
      offersProjectPanel &&
      !(session.chatSurfaceTabId && router.focusedPaneId !== leadingPane.id),
  });
  useKeybinding(
    "global.new-split-chat",
    async () => {
      if (session.chatSurfaceTabId) {
        session.closeChatSurface();
        requestInputFocus();
        return;
      }
      session.drafts.openSessionDraft({ target: "companion", via: "keybinding" });
      requestInputFocus();
    },
    { enabled: () => active },
  );
  useKeybinding(
    "global.toggle-files",
    () => {
      if (companion && companionRef?.name === "files") router.closePane(companion.id);
      else session.openFiles(focusedChatTabId);
      requestInputFocus();
    },
    { enabled: () => active && canShowFocusedDiffPanel },
  );
  useKeybinding(
    "global.open-in-split",
    () => {
      if (session.chatSurfaceTabId) {
        session.moveChatSurfaceToMain();
      } else if (companion && companionRef && ROUTES[companionRef.name].placement === "either") {
        router.moveSurfaceToMain(companion.activeSurfaceIndex);
      } else if (!companion && router.hasHiddenStrip) {
        router.showCompanion();
      } else if (poolInLead && session.activeTab) {
        session.openTabAsSurface(session.activeTab.id);
      } else {
        return;
      }
      requestInputFocus();
    },
    { enabled: () => active },
  );

  const primaryIsListSidebar = $derived(
    leadingRef?.name === "prs" && companionRef?.name === "prReview",
  );
  const primaryMinSize = $derived(
    primaryIsListSidebar ? LIST_PRIMARY_PANE_MIN_SIZE : PRIMARY_PANE_MIN_SIZE,
  );
  const FLUSH_PAGES = new Set([
    "settings",
    "tasks",
    "task",
    "prs",
    "prReview",
    "folio",
  ]);
  const pageFlush = $derived(FLUSH_PAGES.has(leadingRef?.name ?? ""));
  const IMMEDIATE_COMPANIONS = new Set(["review", "task"]);
  const secondaryBounds = $derived({
    min: COMPANION_PANE_MIN_SIZE,
    max: 100 - primaryMinSize,
  });
  const secondaryDefaultSize = $derived(
    primaryIsListSidebar
      ? 100 - LIST_PRIMARY_PANE_SIZE
      : (companion?.defaultSize ?? COMPANION_PANE_DEFAULT_SIZE),
  );

  function handleCompanionDragging(dragging: boolean) {
    isResizingSecondary = dragging;
  }

  let secondaryClosingWidth = $state(560);

  $effect(() => {
    const live = router.companionPane ? [router.companionPane] : [];
    untrack(() => {
      if (live.length === 0 && secondaryPaneEl) {
        secondaryClosingWidth =
          secondaryPaneEl.clientWidth || secondaryClosingWidth;
      }
      companions.sync(live);
      if (
        session.maximizedPaneId &&
        !router.panes.some((pane) => pane.id === session.maximizedPaneId)
      ) {
        session.maximizedPaneId = null;
      }
    });
  });
  $effect(() => () => companions.dispose());

  $effect(() => {
    const paneId = router.focusedPaneId;
    if (paneId === leadingPane.id || !companions.settled.has(paneId)) return;
    const tabId = session.chatTabIn(paneId);
    if (!tabId) return;
    requestAnimationFrame(() => {
      if (router.focusedPaneId !== paneId) return;
      if (session.chatTabIn(paneId) !== tabId) return;
      requestInputFocus({ tabId });
    });
  });

  const projectRailContainerWidth = $derived(
    secondaryVisible
      ? workspaceColumnWidth
      : resolvePrimaryProjectRailContainerWidth(
          conversationSplitWidth || workspaceColumnWidth,
          workspaceWidth,
          sidebarOpen,
          sidebarIsDrawer,
        ),
  );
  const projectRailSoleViewWidth = $derived(
    secondaryVisible ? undefined : workspaceWidth,
  );
  const railOpen = $derived(
    offersProjectPanel &&
      locationChromeVisible &&
      isProjectRailOpen(
        isPrimaryProjectPanelOpen,
        projectRailContainerWidth,
        secondaryMinimizesProjectPanel,
        projectRailRevealed,
        projectRailSoleViewWidth,
      ),
  );
  const pendingProjectRailWidth = $derived(
    projectRailWidth(
      workspaceWidth,
      projectRailContainerWidth,
      settings.projectPanelWidth,
    ),
  );

  $effect(() => {
    const sidebarOverlayOpen = primaryReviewOpen;

    untrack(() => {
      if (sidebarOverlayOpen) {
        if (sidebarOpen) {
          sidebarClosedForOverlay = true;
          snapSidebarForOverlay(closeSidebar);
        }
      } else if (sidebarClosedForOverlay) {
        sidebarClosedForOverlay = false;
        snapSidebarForOverlay(openSidebar);
      }
    });
  });

  $effect(() => {
    const pane = sidebarPane;
    if (!pane) return;
    const showsColumn = sidebarOpen && !sidebarIsDrawer;
    if (showsColumn && pane.isCollapsed()) pane.expand();
    else if (!showsColumn && !pane.isCollapsed()) pane.collapse();
  });

  let lastCompanionMeasure: string | null = null;
  $effect(() => {
    const paneId = companion?.id;
    const defaultSize = secondaryDefaultSize;
    if (!paneId || !secondaryVisible) {
      lastCompanionMeasure = null;
      return;
    }
    const measure = `${paneId}:${defaultSize}`;
    if (measure === lastCompanionMeasure) return;
    const isFirstMeasure = lastCompanionMeasure === null;
    lastCompanionMeasure = measure;
    if (isFirstMeasure || maximizedPaneId !== null) return;
    untrack(() => secondaryPane?.resize(defaultSize));
  });
</script>

<svelte:window
  onkeydown={(event) => {
    if (isDrawerOpen && event.key === "Escape" && !event.defaultPrevented) toggleSidebar();
  }}
/>

{#snippet draftMarkBackdrop()}
  <DraftMark scene={sidebarSky.current} placement="rail" />
{/snippet}

{#snippet dragBar()}
  <div class="drag-bar flex-shrink-0">
    <div class="page-drag-strip" aria-hidden="true"></div>
  </div>
{/snippet}

<div
  class="workspace-body flex flex-1 min-w-0 min-h-0"
  class:is-resizing={isResizingSecondary}
  class:sidebar-snap={sidebarSnapForOverlay}
  class:sidebar-collapsed={!sidebarOpen || sidebarIsDrawer}
  class:has-inset-titlebar={shell.hasInsetTitlebar}
  class:sidebar-drawer-open={isDrawerOpen}
  class:page-flush={pageFlush}
  class:project-panel-open={railOpen}
  class:project-panel-collapsed={enableProjectPanel && !railOpen}
  bind:clientWidth={workspaceBodyWidth}
>
  <OuterScrollbar target={active ? outerScrollTarget : null} />
  {#if isDrawerOpen}
    <button
      type="button"
      class="absolute inset-0 z-39 cursor-default bg-black/20 dark:bg-black/40"
      aria-label="Close sidebar"
      onclick={toggleSidebar}
    ></button>
  {/if}
  <Resizable.PaneGroup
    direction="horizontal"
    keyboardResizeBy={2}
    autoSaveId="solus-workspace-rail"
    class="workspace-pane-group"
  >
    <Resizable.Pane
      bind:this={sidebarPane}
      order={1}
      defaultSize={sidebarOpen ? SIDEBAR_PANE_DEFAULT_SIZE : 0}
      minSize={SIDEBAR_PANE_MIN_SIZE}
      maxSize={SIDEBAR_PANE_MAX_SIZE}
      collapsedSize={0}
      collapsible
      onCollapse={() => {
        if (!sidebarIsDrawer) closeSidebar();
      }}
      onExpand={openSidebar}
      class="workspace-rail-pane"
    >
      {#await sidebarComponent}
        <SidePanel
          region="session-sidebar"
          open={sidebarShowsList}
          managedWidth
          isElevated={false}
          minWidth={SIDEBAR_MIN_WIDTH}
          maxWidth={SIDEBAR_MAX_WIDTH}
          background="color-mix(in oklch, var(--card) 99%, var(--foreground))"
        >
          {#snippet headerLeading()}<div></div>{/snippet}
          <SessionSidebarSkeleton />
        </SidePanel>
      {:then module}
        {@const SessionSidebar = module.default}
        <SessionSidebar
          open={sidebarShowsList}
          managedWidth
          staysAsColumn
          skyScene={sidebarSkyScene}
        />
      {:catch}
        <p role="alert">Could not load this panel.</p>
      {/await}
    </Resizable.Pane>
    <Resizable.Handle
      aria-label="Resize sidebar"
      onDraggingChange={(dragging) => (isResizingSidebar = dragging)}
      disabled={(!sidebarOpen || sidebarIsDrawer) && !isResizingSidebar}
      class={`-translate-x-[4.5px] ${!sidebarOpen || sidebarIsDrawer ? "pointer-events-none opacity-0" : ""}`}
    />

    <Resizable.Pane order={2} class="min-w-0" data-history-swipe-area>
      <div
        class="conversation-split relative flex h-full min-h-0 min-w-0"
        bind:this={conversationSplitEl}
        bind:clientWidth={conversationSplitWidth}
      >
        <SessionSplitDropZone
          split={conversationSplitEl}
          companion={companionPanes.length > 0 ? secondaryPaneEl : null}
          enabled={active && session.hasCompanionPanes && !session.maximizedPaneId}
        />
        <Resizable.PaneGroup
          direction="horizontal"
          keyboardResizeBy={2}
          autoSaveId="solus-workspace-split"
          class="flex-1 min-w-0"
        >
          <Resizable.Pane
            order={1}
            minSize={companionPanes.length > 0 ? primaryMinSize : 100}
            class="min-w-0"
          >
            <div
              class="workspace-column flex h-full min-h-0 min-w-0 flex-col"
              bind:clientWidth={workspaceColumnWidth}
            >
              {@render dragBar()}
              <div
                class="conversation-view flex min-h-0 min-w-0 flex-1"
                {@attach (element) => draftMarkSpan.attachFrame(element)}
              >
                <div
                  class="content-column flex h-full flex-1 flex-col min-h-0 min-w-0 relative"
                >
                  <div class="conversation-card flex-1 flex flex-col min-h-0">
                    <div
                      class="conversation-area flex-1 flex min-h-0 relative"
                      data-conversation-space
                    >
                      {#if active && session.ui.unifiedPickerOpen}
                        {#if UnifiedPicker}
                          <UnifiedPicker
                            open={active && session.ui.unifiedPickerOpen}
                            onClose={() => {
                              session.ui.unifiedPickerOpen = false;
                            }}
                          />
                        {:else if unifiedPickerFailed}
                          <p role="alert">Could not load the search.</p>
                        {:else}
                          <PickerShellSkeleton onClose={() => (session.ui.unifiedPickerOpen = false)} />
                        {/if}
                      {/if}

                      <div
                        class="primary-column relative flex h-full flex-1 flex-col min-w-0"
                        style={composerDock.columnStyle(conversationChromeVisible)}
                        data-composer-column
                      >
                        {#if showLeadingBand}
                          <SessionBreadcrumb
                            tabId={leadingDraft ? "" : session.activeTabId}
                            draft={leadingDraft}
                            showNewSessionAction={bandOffersNewSession}
                          />
                        {/if}
                        <div
                          class="conversation-pool flex min-h-0 flex-1 flex-col"
                          class:mode-hidden={!poolInLead}
                          onfocusin={() => router.focusPane(leadingPane.id)}
                        >
                          <ConversationPool
                            {active}
                            surfaceVisible={active && conversationChromeVisible}
                          />
                        </div>
                        {#if !poolInLead}
                          <Pane
                            pane={leadingPane}
                            surface={leadingRef}
                            surfaceVisible={active}
                            {onAttachFile}
                            {onScreenshot}
                          />
                        {/if}

                        <div
                          bind:this={inputDockEl}
                          class="input-dock no-drag absolute inset-x-0 bottom-0 z-10 px-4 pt-1.5 pb-2.5"
                          data-composer-dock
                          class:mode-hidden={!conversationChromeVisible}
                          onfocusin={() => router.focusPane(leadingPane.id)}
                        >
                          {@render inputRow()}
                        </div>

                      </div>
                    </div>
                  </div>
                </div>
                {#if showsProjectRail}
                  <div
                    class="project-rail contents"
                    class:mode-hidden={!locationChromeVisible}
                  >
                    {#await projectPanelComponent}
                      <SidePanel
                        side="right"
                        region="project-panel"
                        open={railOpen}
                        flush
                        width={pendingProjectRailWidth}
                        minWidth={SIDEBAR_MIN_WIDTH}
                        maxWidth={SIDEBAR_MAX_WIDTH}
                        background="var(--solus-container-bg)"
                        backdrop={draftMarkSpan.hasPane ? draftMarkBackdrop : undefined}
                      >
                        <ProjectPanelSkeleton />
                      </SidePanel>
                    {:then module}
                      {@const ProjectPanel = module.default}
                      <ProjectPanel
                        sourceId={leadingDraft?.id ?? session.activeTabId}
                        {active}
                        containerWidth={projectRailContainerWidth}
                        {workspaceWidth}
                        soleViewWorkspaceWidth={projectRailSoleViewWidth}
                        revealed={projectRailRevealed}
                        minimized={secondaryMinimizesProjectPanel}
                        backdrop={draftMarkSpan.hasPane ? draftMarkBackdrop : undefined}
                        onCollapse={() => toggleProjectPanel()}
                      />
                    {:catch}
                      <p role="alert">Could not load this panel.</p>
                    {/await}
                  </div>
                {/if}
              </div>
            </div>
          </Resizable.Pane>

          {#each companionPanes as pane, index (pane.id)}
            {@const closing = companions.isClosing(pane.id)}
            {@const ref = activeSurface(pane)}
            {@const maximized = session.maximizedPaneId === pane.id}
            {#if !closing}
              <Resizable.Handle
                aria-label="Resize panel"
                disabled={maximized}
                class={maximized ? "pointer-events-none opacity-0" : ""}
                onDraggingChange={handleCompanionDragging}
              />
            {/if}
            <Resizable.Pane
              bind:this={secondaryPane}
              bind:ref={secondaryPaneEl}
              order={index + 2}
              defaultSize={secondaryDefaultSize}
              minSize={secondaryBounds.min}
              maxSize={secondaryBounds.max}
              class={`secondary-pane-wrap relative ${
                closing ? "secondary-pane-wrap--closing" : ""
              } ${isResizingSecondary ? "is-resizing" : ""}`}
              style={closing ? `width:${secondaryClosingWidth}px` : undefined}
            >
              {#if companions.settled.has(pane.id) || IMMEDIATE_COMPANIONS.has(ref?.name ?? "")}
                <div
                  class="secondary-pane-content flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--solus-container-border)_85%,transparent)] bg-(--solus-container-bg) shadow-[0_1px_2px_rgba(42,38,24,0.03),0_8px_24px_-12px_rgba(42,38,24,0.08)] dark:border-[color-mix(in_srgb,var(--solus-text-primary)_11%,transparent)] dark:shadow-none"
                  class:secondary-pane-content--maximized={maximized}
                  class:secondary-pane-content--continuous={IMMEDIATE_COMPANIONS.has(ref?.name ?? "")}
                  onfocusin={() => router.focusPane(pane.id)}
                >
                  {#if CompanionSurfaceStrip}
                    <CompanionSurfaceStrip {pane} />
                  {:else}
                    <div class="h-(--solus-chrome-row-h,2.5rem) shrink-0 pointer-coarse:h-12"></div>
                  {/if}
                  <div class="companion-surfaces relative min-h-0 flex-1">
                    {#each pane.surfaces as surface, surfaceIndex (surfaceKey(surface))}
                      {@const isActiveSurface = surfaceIndex === pane.activeSurfaceIndex}
                      {#if isActiveSurface || ROUTES[surface.name].keepAlive}
                        <div class="h-full min-h-0" class:mode-hidden={!isActiveSurface}>
                          <Pane
                            {pane}
                            {surface}
                            surfaceVisible={active && secondaryVisible && isActiveSurface}
                            {onAttachFile}
                            {onScreenshot}
                          />
                        </div>
                      {/if}
                    {/each}
                  </div>
                </div>
              {/if}
            </Resizable.Pane>
          {/each}
        </Resizable.PaneGroup>
      </div>
    </Resizable.Pane>
  </Resizable.PaneGroup>
  {#if active && leadingRef?.name !== "settings"}
    <div
      class="no-drag absolute top-(--solus-sidebar-toggle-top) left-(--solus-sidebar-toggle-left) z-41 flex"
    >
      <FramePanelButton
        variant="sidebar"
        size="header"
        onDarkSky={hasLoadedSidebar && sidebarShowsList && isSidebarSkyDark}
      />
    </div>
  {/if}
</div>

{#if homeSessionMenu}
  {@const menu = homeSessionMenu}
  {#await import("../session/SessionContextMenu.svelte") then { default: SessionContextMenu }}
    <SessionContextMenu
      x={menu.x}
      y={menu.y}
      tabId={menu.tabId}
      onClose={() => (homeSessionMenu = null)}
    />
  {/await}
{/if}

{#if active && router.at("settings")}
  <SettingsDialog />
{/if}

<style>
  .workspace-body {
    position: relative;
    --solus-pane-gutter: 8px;
  }
  :global(.workspace-rail-pane) {
    background: var(--solus-container-bg);
    min-width: var(--solus-places-column-w);
    transition: flex-grow 240ms cubic-bezier(0.2, 0, 0, 1);
  }
  :global(
    .workspace-pane-group:has([data-pane-resizer][data-active])
      .workspace-rail-pane
  ) {
    transition: none;
  }
  .workspace-body.sidebar-drawer-open :global(.workspace-rail-pane .side-panel-shell) {
    position: absolute;
    inset-block: 0;
    left: 0;
    z-index: 40;
    width: min(20rem, calc(100% - 3rem)) !important;
  }
  .drag-bar {
    height: auto;
    flex-shrink: 0;
    position: relative;
  }
  .primary-column,
  :global(.secondary-pane-wrap) {
    --solus-pane-chrome-inset: 6.25rem;
  }
  .primary-column,
  .secondary-pane-content {
    container: pane / inline-size;
  }
  .secondary-pane-content:not(.secondary-pane-content--maximized) {
    --solus-container-bg: var(--altitude-canvas, #fffffe);
    --background: var(--solus-container-bg);
    --solus-diff-surface: var(--solus-container-bg);
  }
  :global(.dark) .secondary-pane-content:not(.secondary-pane-content--maximized) {
    --solus-container-bg: color-mix(in oklch, white 4%, var(--altitude-canvas, #262522));
  }
  @media (pointer: coarse) {
    .primary-column,
    :global(.secondary-pane-wrap) {
      --solus-pane-chrome-inset: 9.625rem;
    }
  }
  :global(.secondary-pane-wrap) {
    padding: var(--solus-pane-gutter) var(--solus-pane-gutter)
      var(--solus-pane-gutter) 0;
    opacity: 1;

    transition:
      transform 180ms cubic-bezier(0.2, 0, 0, 1),
      opacity 160ms cubic-bezier(0.2, 0, 0, 1);
  }
  :global(.secondary-pane-wrap--closing) {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 20;
    flex: none;
    opacity: 0;
    transform: translateX(0.375rem);
    pointer-events: none;
  }
  .secondary-pane-content--maximized {
    position: fixed;
    inset: 0;
    z-index: 1000;
    background: var(--solus-container-bg);
    border: 0;
    border-radius: 0;
    box-shadow: none;
    --solus-chrome-lead-inset: var(--solus-traffic-light-inset);
    --solus-page-top-inset: var(--solus-titlebar-height);
  }
  .companion-surfaces {
    --solus-chrome-row-h: 2.5rem;
    --solus-chrome-lead-inset: 0px;
    --solus-page-top-inset: 0px;
    --solus-pane-chrome-inset: 0px;
  }
  .content-column {
    padding: 0 var(--solus-pane-gutter) var(--solus-pane-gutter) 0;
  }
  .workspace-body {
    --solus-places-column-w: calc(2.75rem + 10px);
    --solus-sidebar-toggle-left: calc(
      (var(--solus-places-column-w) - var(--solus-titlebar-control-size)) / 2
    );
    --solus-sidebar-toggle-top: calc(
      5px + (var(--solus-chrome-row-h) - var(--solus-titlebar-control-size)) / 2
    );
    --solus-sidebar-toggle-end: calc(
      var(--solus-sidebar-toggle-left) + var(--solus-titlebar-control-size)
    );
    --solus-sidebar-brand-left: calc(var(--solus-sidebar-toggle-end) + 0.375rem);
  }
  .workspace-body.has-inset-titlebar {
    --solus-sidebar-toggle-left: calc(
      var(--solus-traffic-light-end) + var(--solus-titlebar-control-gap)
    );
    --solus-sidebar-toggle-top: var(--solus-titlebar-control-top);
  }
  .workspace-body.sidebar-collapsed .content-column {
    padding-left: var(--solus-pane-gutter);
    --solus-column-window-left: calc(
      var(--solus-places-column-w) + var(--solus-pane-gutter)
    );
  }
  .workspace-body.has-inset-titlebar.sidebar-collapsed .workspace-column,
  .workspace-body.has-inset-titlebar.sidebar-collapsed .primary-column {
    --solus-chrome-lead-inset: max(
      0.625rem,
      calc(
        var(--solus-sidebar-toggle-end) + var(--solus-titlebar-control-gap) -
          var(--solus-column-window-left, 0px)
      )
    );
    --solus-page-top-inset: var(--solus-titlebar-height);
  }
  .workspace-body.project-panel-open .content-column {
    padding-right: 0;
  }
  .workspace-body.page-flush .content-column {
    padding: 0;
    --solus-column-window-left: 0px;
  }
  .workspace-body.sidebar-collapsed.page-flush .content-column {
    --solus-column-window-left: var(--solus-places-column-w);
  }
  .conversation-card {
    background: var(--solus-container-bg);
    overflow: hidden;
  }
  .mode-hidden {
    display: none !important;
  }
  .conversation-area {
    overflow: hidden;
  }
  .input-dock {
    contain: layout paint;
    background: var(--solus-container-bg);
  }
  .input-dock:has(:global([data-composer-stash-drawer])) {
    contain: layout;
  }
  .workspace-body.is-resizing,
  .is-resizing {
    user-select: none;
    cursor: col-resize;
  }
  .workspace-body.is-resizing :global(.side-panel-shell) {
    transition: none;
  }
  .workspace-body.sidebar-snap :global(.workspace-rail-pane),
  .workspace-body.sidebar-snap :global(.side-panel-shell) {
    transition: none;
  }
  .project-rail :global(.side-panel-shell) {
    transition: none;
  }
  :global(html.solus-resizing .workspace-rail-pane),
  :global(html.solus-resizing .side-panel-shell),
  :global(html.solus-resizing .secondary-pane-wrap) {
    transition: none;
  }
  .secondary-pane-content {
    animation: secondary-content-in 160ms cubic-bezier(0.2, 0, 0, 1) backwards;
  }
  .secondary-pane-content--continuous {
    animation: none;
  }
  @keyframes secondary-content-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .secondary-pane-content {
      animation: none;
    }
    :global(.workspace-rail-pane),
    :global(.secondary-pane-wrap) {
      transition: none;
    }
  }
  .page-drag-strip {
    height: 0;
  }
  .mode-hidden {
    display: none !important;
  }
</style>
