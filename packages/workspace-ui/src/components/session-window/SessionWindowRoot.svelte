<script lang="ts">
  import { BitsConfig } from "bits-ui";
  import { onMount, untrack } from "svelte";
  import { PictureInPicture2 as ReturnIcon } from "@lucide/svelte";
  import { getClientShellContext, getSettingsContext, getWorkspaceContext } from "../../contexts";
  import { setClientShellContext } from "../../contexts/app/client-shell.svelte";
  import { sessionWindowPaneId, type SessionWindow } from "../../contexts/workspace/session-windows/session-windows.svelte";
  import { afterPaint } from "../../lib/after-paint";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { getKeybindingsContext, KeybindingsContext, setKeybindingsContext } from "../../lib/keybindings/dispatcher.svelte";
  import { comboHint, type BindingId } from "../../lib/keybindings/manifest";
  import { installGlobalDispatcher, useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import { setOwnerWindow } from "../../lib/owner-window";
  import { sessionTitle } from "../../lib/sessionUtils";
  import { conversationViewStates } from "../conversation/lib/conversation-view-state.svelte";
  import LazyConversationView from "../conversation/LazyConversationView.svelte";
  import EditorInputCard from "../input/EditorInputCard.svelte";
  import { setPopoverLayer } from "../popoverLayer.svelte";
  import RouteLoadError from "../ui/RouteLoadError.svelte";
  import { Button } from "../ui/button";
  import { toastSurface } from "../ui/sonner/toast-surface.svelte";
  import * as Tooltip from "../ui/tooltip";
  import { createSessionWindowShell } from "../../contexts/workspace/session-windows/session-window-shell.svelte";

  interface Props {
    sessionWindow: SessionWindow;
    onAttachFile: (tabId: string, files?: File[]) => void | Promise<void>;
    onScreenshot: ((tabId: string) => void | Promise<void>) | null;
  }
  let { sessionWindow, onAttachFile, onScreenshot }: Props = $props();

  const MAIN_WINDOW_SHORTCUTS: BindingId[] = [
    "global.focus-input",
    "global.attach-file",
    "global.screenshot",
    "global.toggle-reasoning",
    "global.permission-menu",
    "global.toggle-diff-panel",
    "global.copy-pane-target",
    "global.zoom-in",
    "global.zoom-out",
    "global.zoom-reset",
  ];

  const workspace = getWorkspaceContext();
  const settings = getSettingsContext();
  const mainKeybindings = getKeybindingsContext();
  const { ownerWindow, sessionId } = untrack(() => sessionWindow);
  const paneId = sessionWindowPaneId(sessionId);
  const tabId = $derived(workspace.tabIdForSession(sessionId));
  const session = $derived(workspace.sessions.byId[sessionId]);
  const title = $derived(session ? sessionTitle(session) : "Solus");
  let overlayEl = $state<HTMLElement | null>(null);

  setOwnerWindow(ownerWindow);
  setClientShellContext(createSessionWindowShell(getClientShellContext(), untrack(() => sessionWindow)));
  setPopoverLayer({ get el() { return overlayEl; } });
  const keybindings = new KeybindingsContext();
  setKeybindingsContext(keybindings);
  installGlobalDispatcher(keybindings, () => settings.keybindings);
  for (const id of MAIN_WINDOW_SHORTCUTS) useKeybinding(id, () => mainKeybindings.runAction(id));
  useKeybinding("global.toggle-session-window", returnToMainWindow);
  useKeybinding("global.close-tab", returnToMainWindow);

  function returnToMainWindow() {
    void workspace.returnSessionToMainWindow(sessionId);
  }

  $effect(() => {
    ownerWindow.document.title = title;
  });

  $effect(() => {
    if (overlayEl && workspace.sessionWindows.focusedSessionId === sessionId) return toastSurface.attach(overlayEl);
  });

  $effect(() => {
    if (!tabId) void workspace.sessionWindows.close(sessionId);
  });

  onMount(() => {
    void afterPaint().then(() => requestInputFocus({ tabId }));
  });

  function holdsFiles(event: DragEvent): boolean {
    return event.dataTransfer?.types.includes("Files") ?? false;
  }

  function dropFiles(event: DragEvent) {
    if (!holdsFiles(event)) return;
    event.preventDefault();
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (tabId && files.length > 0) void onAttachFile(tabId, files);
  }
</script>

<BitsConfig defaultPortalTo={ownerWindow.document.body}>
  <Tooltip.Provider delayDuration={700} skipDelayDuration={300} disableHoverableContent ignoreNonKeyboardFocus>
    <div
      bind:this={overlayEl}
      data-solus-ui
      class="click-through-shell pointer-events-none fixed inset-0 z-[10010]"
    ></div>
    <main
      class="@container/pane flex h-full min-h-0 flex-col bg-(--solus-container-bg) text-(--solus-text-primary)"
      ondragover={(event) => {
        if (holdsFiles(event)) event.preventDefault();
      }}
      ondrop={dropFiles}
    >
      <header
        class="workspace-titlebar flex h-(--solus-chrome-row-h,2.5rem) shrink-0 items-center gap-2 pr-2.5 pl-[max(1rem,var(--solus-traffic-light-inset,0px))]"
      >
        <h1 class="min-w-0 flex-1 truncate text-workspace-chrome font-medium">{title}</h1>
        <Tooltip.Root>
          <Tooltip.Trigger>
            {#snippet child({ props })}
              <Button {...props} variant="ghost" size="icon-sm" aria-label="Return to main window" onclick={returnToMainWindow}>
                <ReturnIcon />
              </Button>
            {/snippet}
          </Tooltip.Trigger>
          <Tooltip.Content>Return to main window {comboHint("global.toggle-session-window")}</Tooltip.Content>
        </Tooltip.Root>
      </header>

      <svelte:boundary onerror={(error) => console.error("session window crashed", error)}>
        {#if tabId}
          {@const conversationTabId = tabId}
          {#key conversationTabId}
            <div class="contents" data-composer-column>
              <div class="flex min-h-0 flex-1 flex-col">
                <LazyConversationView
                  tabId={conversationTabId}
                  forceVisible
                  surfaceVisible={sessionWindow.isVisible}
                  {paneId}
                  viewState={conversationViewStates(workspace).forTab(conversationTabId)}
                />
              </div>
              <div class="shrink-0 px-4 pt-1.5 pb-2.5" data-composer-dock>
                <EditorInputCard
                  active
                  class="mx-auto max-w-(--solus-reading-max)"
                  tabId={conversationTabId}
                  {paneId}
                  onAttachFile={() => onAttachFile(conversationTabId)}
                  onScreenshot={onScreenshot ? () => onScreenshot(conversationTabId) : null}
                />
              </div>
            </div>
          {/key}
        {/if}
        {#snippet failed(error, retry)}
          <RouteLoadError {error} onRetry={retry} />
        {/snippet}
      </svelte:boundary>
    </main>
  </Tooltip.Provider>
</BitsConfig>
