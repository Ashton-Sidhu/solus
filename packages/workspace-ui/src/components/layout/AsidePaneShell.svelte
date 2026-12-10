<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import {
    getWorkspaceContext,
    getSettingsContext,
    getClientShellContext,
  } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { afterPaint } from "../../lib/after-paint";
  import { useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import {
    canExpandProjectRail,
    isProjectRailOpen,
    projectRailWidth,
    toggleProjectRail,
  } from "../project-panel/lib/rail-width";
  import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from "./lib/workspace-body";
  import SidePanel from "./SidePanel.svelte";
  import ProjectPanelSkeleton from "../project-panel/ProjectPanelSkeleton.svelte";
  import SessionBreadcrumb from "../conversation/SessionBreadcrumb.svelte";
  import type { PaneId } from "../../contexts/workspace/routing/location";
  import type { SessionDraft } from "../../contexts/workspace/session-draft.svelte";

  interface Props {
    paneId: PaneId;
    tabId?: string;
    draft?: SessionDraft | null;
    centered?: boolean;
    surfaceVisible?: boolean;
    onClose: () => void;
    closeLabel: string;
    body: Snippet;
  }

  let {
    paneId,
    tabId,
    draft = null,
    centered = false,
    surfaceVisible = true,
    onClose,
    closeLabel,
    body,
  }: Props = $props();

  const projectPanelComponent = afterPaint().then(() => import("../project-panel/ProjectPanel.svelte"));

  const session = getWorkspaceContext();
  const settings = getSettingsContext();
  const shell = getClientShellContext();
  let paneWidth = $state(0);
  const isLeading = $derived(paneId === session.router.leadingPane.id);

  let railRevealed = $state(false);
  const paneSession = $derived(tabId ? session.sessionFor(tabId) : undefined);
  const offersProjectPanel = $derived(!paneSession || !session.cloudTranscripts.hasNoMachine(paneSession));

  function toggleRail() {
    const { open, revealed } = toggleProjectRail(
      settings.splitProjectPanelOpen,
      paneWidth,
      railRevealed,
    );
    railRevealed = revealed;
    settings.setLayout("splitProjectPanelOpen", open);
    requestInputFocus(tabId ? { tabId } : undefined);
  }

  let handledPanelReveal = untrack(() => session.panelSectionReveal?.seq ?? 0);
  $effect(() => {
    const reveal = session.panelSectionReveal;
    if (!reveal || reveal.seq === handledPanelReveal) return;
    handledPanelReveal = reveal.seq;
    if (!tabId || reveal.tabId !== tabId || tabId !== session.chatSurfaceTabId) return;
    untrack(() => {
      if (!isProjectRailOpen(settings.splitProjectPanelOpen, paneWidth, false, railRevealed)) toggleRail();
    });
  });

  useKeybinding("global.toggle-project-panel", () => toggleRail(), {
    enabled: () =>
      surfaceVisible &&
      offersProjectPanel &&
      !!tabId &&
      tabId === session.chatSurfaceTabId &&
      session.router.focusedPaneId !== session.router.leadingPane.id,
  });
  const railWorkspaceWidth = $derived(shell.workAreaWidth);
  const splitRailOpen = $derived(
    isProjectRailOpen(settings.splitProjectPanelOpen, paneWidth, false, railRevealed),
  );
  const pendingSplitRailWidth = $derived(
    projectRailWidth(railWorkspaceWidth, paneWidth, settings.splitProjectPanelWidth),
  );
</script>

<div
  class="flex h-full min-h-0 min-w-0 bg-(--solus-container-bg)"
  onfocusin={() => session.router.focusPane(paneId)}
  bind:clientWidth={paneWidth}
>
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <div
      class="workspace-titlebar split-chat-chrome flex h-(--solus-chrome-row-h,2.5rem) shrink-0 items-center justify-end gap-1 pr-2.5 pl-[max(0.625rem,var(--solus-chrome-lead-inset,0px))]"
    >
      <SessionBreadcrumb
        tabId={tabId ?? ""}
        {draft}
        variant="inline"
        showNewSessionAction={false}
        showProjectPanelAction={offersProjectPanel}
        projectPanelOpen={!canExpandProjectRail(
          settings.splitProjectPanelOpen,
          paneWidth,
          railRevealed,
        )}
        onProjectPanelToggle={toggleRail}
        onClose={isLeading ? onClose : undefined}
        {closeLabel}
      />
    </div>

    <div
      class="aside-column flex min-h-0 min-w-0 flex-1 flex-col"
      class:justify-center={centered}
    >
      {@render body()}
    </div>
  </div>

  {#if offersProjectPanel}
  {#await projectPanelComponent}
    <SidePanel
      side="right"
      region="project-panel"
      open={splitRailOpen}
      flush
      width={pendingSplitRailWidth}
      minWidth={SIDEBAR_MIN_WIDTH}
      maxWidth={SIDEBAR_MAX_WIDTH}
      background="var(--solus-container-bg)"
    >
      <ProjectPanelSkeleton />
    </SidePanel>
  {:then module}
    {@const ProjectPanel = module.default}
    <ProjectPanel
      sourceId={tabId ?? draft?.id ?? ""}
      isSplit
      containerWidth={paneWidth}
      workspaceWidth={railWorkspaceWidth}
      revealed={railRevealed}
      active={surfaceVisible}
      onCollapse={toggleRail}
    />
  {:catch}
    <p role="alert">Could not load this panel.</p>
  {/await}
  {/if}
</div>
