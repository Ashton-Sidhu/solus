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
    toggleProjectRail,
  } from "../project-panel/lib/rail-width";
  import SessionBreadcrumb from "../conversation/SessionBreadcrumb.svelte";
  import type { PaneId } from "../../contexts/workspace/routing/location";
  import type { SessionDraft } from "../../contexts/workspace/session-draft.svelte";

  /**
   * The chrome a pane beside the leading one draws around a conversation or a
   * draft: the band that says where you are, the project rail, and the way out.
   * Both surfaces need the identical header, so it is defined once here rather
   * than per surface — a surface that forgets its own header is bare with no
   * error to say so, which is exactly how the draft pane shipped without one.
   *
   * The leading pane's equivalent is assembled by `WorkspaceBody`, because there
   * the band floats over a transcript the pool owns rather than sitting in a row.
   */
  interface Props {
    paneId: PaneId;
    /** The conversation this pane holds, once one has started. */
    tabId?: string;
    /** The draft it holds instead, before one has. Exactly one of the two. */
    draft?: SessionDraft | null;
    /** Centre the body as one block: an empty session and a draft are both a
     *  headline sitting on a composer, not a transcript with a floor. */
    centered?: boolean;
    /** False while the owning surface is mounted but hidden. */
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

  // Same deferred module `WorkspaceBody` loads for the leading rail. A static
  // import here would put the panel back into the startup bundle.
  const projectPanelComponent = afterPaint().then(() => import("../project-panel/ProjectPanel.svelte"));

  const session = getWorkspaceContext();
  const settings = getSettingsContext();
  const shell = getClientShellContext();
  let paneWidth = $state(0);
  // A session outside a Git repository has no project panel (`offersProjectPanel`).
  const offersRail = $derived(session.offersProjectPanel(tabId ?? draft?.id ?? ""));
  // A conversation can end up in the leading pane — "Ask Solus" beside a review
  // already showing in the companion puts it there, and so does moving a pane
  // across. This shell is then the leftmost surface, and its row has to clear
  // the frame's own controls the way every other leading chrome row does.
  // Beside the leading pane it sits under the companion strip, which draws the
  // seam and closes the tab, so the row offers no close of its own.
  const isLeading = $derived(paneId === session.router.leadingPane.id);

  // The user opened the rail in a pane too narrow for it to open on its own.
  let railRevealed = $state(false);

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

  // A link that shows a section of this rail (the background row's Running
  // servers) opens it as the toggle would, also where it is hidden for width.
  let handledPanelReveal = untrack(() => session.panelSectionReveal?.seq ?? 0);
  $effect(() => {
    const reveal = session.panelSectionReveal;
    if (!reveal || reveal.seq === handledPanelReveal) return;
    handledPanelReveal = reveal.seq;
    if (!offersRail || !tabId || reveal.tabId !== tabId || tabId !== session.chatSurfaceTabId) return;
    untrack(() => {
      if (!isProjectRailOpen(settings.splitProjectPanelOpen, paneWidth, false, railRevealed)) toggleRail();
    });
  });

  // The split chat's rail answers the shortcut while a companion pane holds
  // focus; `WorkspaceBody` answers it for the leading rail otherwise.
  useKeybinding("global.toggle-project-panel", () => toggleRail(), {
    enabled: () =>
      surfaceVisible &&
      offersRail &&
      !!tabId &&
      tabId === session.chatSurfaceTabId &&
      session.router.focusedPaneId !== session.router.leadingPane.id,
  });
</script>

<div
  class="flex h-full min-h-0 min-w-0 bg-(--solus-container-bg)"
  onfocusin={() => session.router.focusPane(paneId)}
  bind:clientWidth={paneWidth}
>
  <!-- The header belongs to the conversation column. The project rail starts
       at the top of the pane, beside both header and body, like the leading rail. -->
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <div
      class="workspace-titlebar split-chat-chrome flex h-(--solus-chrome-row-h,2.5rem) shrink-0 items-center justify-end gap-1 pr-2.5 pl-[max(0.625rem,var(--solus-chrome-lead-inset,0px))]"
    >
      <SessionBreadcrumb
        tabId={tabId ?? ""}
        {draft}
        variant="inline"
        showNewSessionAction={false}
        showProjectPanelAction
        projectPanelOpen={!offersRail || !canExpandProjectRail(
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

  {#await projectPanelComponent then module}
    {@const ProjectPanel = module.default}
    <ProjectPanel
      sourceId={tabId ?? draft?.id ?? ""}
      isSplit
      containerWidth={paneWidth}
      workspaceWidth={shell.workAreaWidth}
      revealed={railRevealed}
      minimized={!offersRail}
      active={surfaceVisible}
      onCollapse={toggleRail}
    />
  {:catch}
    <p role="alert">Could not load this panel.</p>
  {/await}
</div>
