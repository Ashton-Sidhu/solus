<script lang="ts">
  import { BitsConfig } from "bits-ui";
  import { onMount, tick, untrack } from "svelte";
  import { Files, GitCompare, MessageSquare, SquareTerminal, PictureInPicture2 as ReturnIcon } from "@lucide/svelte";
  import { getClientShellContext, getSettingsContext, getWorkspaceContext, hosts } from "../../contexts";
  import { setClientShellContext } from "../../contexts/app/client-shell.svelte";
  import { sessionWindowPaneId, type SessionWindow } from "../../contexts/workspace/session-windows/session-windows.svelte";
  import { workingPlace, runHost } from "../../contexts/workspace/run-location";
  import { FILE_PREVIEW_EVENT, filePreviewMediaKind, type FilePreviewRequest } from "../../lib/filePreview";
  import MediaFileModal from "../files/MediaFileModal.svelte";
  import SessionWindowPane from "./SessionWindowPane.svelte";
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
    "global.attach-file",
    "global.screenshot",
    "global.toggle-reasoning",
    "global.permission-menu",
    "global.copy-pane-target",
    "global.zoom-in",
    "global.zoom-out",
    "global.zoom-reset",
  ];

  const workspace = getWorkspaceContext();
  const settings = getSettingsContext();
  const mainKeybindings = getKeybindingsContext();
  const { ownerWindow, sessionId, panes } = untrack(() => sessionWindow);
  const paneId = sessionWindowPaneId(sessionId);
  const tabId = $derived(workspace.tabIdForSession(sessionId));
  const session = $derived(workspace.sessions.byId[sessionId]);
  const title = $derived(session ? sessionTitle(session) : "Solus");
  let overlayEl = $state<HTMLElement | null>(null);

  setOwnerWindow(ownerWindow);
  const shell = createSessionWindowShell(getClientShellContext(), untrack(() => sessionWindow));
  setClientShellContext(shell);
  const place = $derived(workingPlace(session?.run));
  const hasFolder = $derived(!!place && place.path !== "~" && place.serverId === runHost(session?.run));
  let media = $state.raw<FilePreviewRequest | null>(null);
  const folderKey = $derived(JSON.stringify([place?.serverId, place?.path]));
  let lastFolder = untrack(() => folderKey);
  $effect.pre(() => {
    if (folderKey === lastFolder) return;
    lastFolder = folderKey;
    panes.reset();
    media = null;
  });
  const narrow = $derived(shell.workAreaWidth < 780);
  const soloTerminal = $derived(narrow || shell.workAreaHeight < 540);
  const showTerminal = $derived(panes.terminalVisible && !panes.maximized && (!soloTerminal || panes.focus === "terminal"));
  const showPane = $derived(!!panes.active && (!narrow || panes.focus === panes.active) && !(soloTerminal && showTerminal));
  const showChat = $derived(!(showPane && (narrow || panes.maximized)) && !(soloTerminal && showTerminal));
  let companion = $state<HTMLElement>();
  setPopoverLayer({ get el() { return overlayEl; } });
  const keybindings = new KeybindingsContext();
  setKeybindingsContext(keybindings);
  installGlobalDispatcher(keybindings, () => settings.keybindings);
  for (const id of MAIN_WINDOW_SHORTCUTS) useKeybinding(id, () => mainKeybindings.runAction(id));
  useKeybinding("global.toggle-session-window", returnToMainWindow);
  useKeybinding("global.close-tab", returnToMainWindow);

  useKeybinding("global.focus-input", () => panes.select("chat"));
  useKeybinding("global.toggle-files", toggleFiles);
  useKeybinding("global.toggle-diff-panel", toggleDiff);
  useKeybinding("conversation.open-files", () => { if (tabId && hasFolder) workspace.showDiff(tabId); });
  useKeybinding("global.working-tree-diff", () => { if (tabId && hasFolder) workspace.toggleDiff(tabId, { kind: "working-tree" }, true); });
  useKeybinding("orb.open-terminal", toggleTerminal);
  useKeybinding("global.git-open-terminal", toggleTerminal);
  useKeybinding("pane.maximize", () => { panes.maximized = !panes.maximized; }, { enabled: () => showPane && !narrow });

  function toggleFiles() {
    if (!tabId || !hasFolder) return;
    if (showPane && panes.active === "files") panes.hidePane();
    else if (panes.files) panes.select("files");
    else workspace.openFiles(tabId);
  }

  function toggleDiff() {
    if (!tabId || !hasFolder) return;
    if (showPane && panes.active === "review") panes.hidePane();
    else if (panes.review) panes.select("review");
    else workspace.showDiff(tabId);
  }

  function toggleTerminal() {
    if (showTerminal && panes.focus === "terminal") panes.hideTerminal();
    else if (hasFolder) panes.select("terminal");
  }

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

  $effect(() => {
    const epoch = panes.focusEpoch;
    if (!epoch) return;
    void tick().then(() => {
      if (epoch !== panes.focusEpoch) return;
      if (panes.focus === "chat") requestInputFocus({ tabId });
      else if (panes.focus === panes.active) companion?.focus();
    });
  });

  onMount(() => {
    void afterPaint().then(() => { if (!panes.focusEpoch) requestInputFocus({ tabId }); });
    function preview(event: Event) {
      const file: FilePreviewRequest | undefined = event instanceof CustomEvent ? event.detail : undefined;
      if (!tabId || !file?.path) return;
      const mediaKind = file.mediaKind ?? filePreviewMediaKind(file.path);
      if (!mediaKind) return workspace.openFileInFiles(file, tabId, file.source?.cwd);
      media = {
        ...file, tabId, mediaKind,
        source: {
          ...file.source,
          serverId: file.source?.serverId ?? runHost(session?.run),
          cwd: file.source?.cwd ?? place?.path,
          ctx: file.source?.ctx ?? workspace.ctxFor(tabId),
        },
      };
    }
    function cycle(event: KeyboardEvent) {
      if (event.key !== "F6" || event.metaKey || event.ctrlKey || event.altKey || media) return;
      event.preventDefault();
      event.stopPropagation();
      const targets: (typeof panes.focus)[] = ["chat"];
      if (panes.active) targets.push(panes.active);
      if (panes.terminalOpen) targets.push("terminal");
      panes.select(targets[(targets.indexOf(panes.focus) + (event.shiftKey ? -1 : 1) + targets.length) % targets.length]);
    }
    ownerWindow.addEventListener(FILE_PREVIEW_EVENT, preview);
    ownerWindow.addEventListener("keydown", cycle, true);
    return () => {
      ownerWindow.removeEventListener(FILE_PREVIEW_EVENT, preview);
      ownerWindow.removeEventListener("keydown", cycle, true);
    };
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
        <div class="no-drag flex items-center gap-0.5">
          {#each [
            { label: "Chat", icon: MessageSquare, selected: showChat && panes.focus === "chat", action: () => panes.select("chat"), hint: comboHint("global.focus-input"), enabled: true },
            { label: "Files", icon: Files, selected: showPane && panes.active === "files", action: toggleFiles, hint: comboHint("global.toggle-files"), enabled: hasFolder },
            { label: "Changes", icon: GitCompare, selected: showPane && panes.active === "review", action: toggleDiff, hint: comboHint("global.toggle-diff-panel"), enabled: hasFolder },
            { label: "Terminal", icon: SquareTerminal, selected: showTerminal, action: toggleTerminal, hint: comboHint("orb.open-terminal"), enabled: hasFolder },
          ] as item}
            <Tooltip.Root>
              <Tooltip.Trigger>
                {#snippet child({ props })}
                  <Button {...props} variant="ghost" size={shell.workAreaWidth >= 940 ? "sm" : "icon-sm"} aria-label={item.label} aria-pressed={item.selected}
                    class="aria-pressed:bg-(--solus-accent-light) aria-pressed:text-(--solus-accent)" disabled={!item.enabled} onclick={item.action}>
                    <item.icon class="size-4" />
                    {#if shell.workAreaWidth >= 940}<span class="text-workspace-chrome">{item.label}</span>{/if}
                  </Button>
                {/snippet}
              </Tooltip.Trigger>
              <Tooltip.Content>{item.label} {item.hint} · F6 to switch panes</Tooltip.Content>
            </Tooltip.Root>
          {/each}
        </div>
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
            <div class="min-h-0 flex-1 {soloTerminal && showTerminal ? 'hidden' : 'flex'}">
              <div class="@container/pane min-h-0 min-w-0 flex-1 flex-col {showChat ? 'flex' : 'hidden'}" data-composer-column
                onfocusin={() => { panes.focus = "chat"; }}>
                <div class="flex min-h-0 flex-1 flex-col">
                  <LazyConversationView
                    tabId={conversationTabId}
                    forceVisible
                    surfaceVisible={sessionWindow.isVisible && showChat}
                    {paneId}
                    viewState={conversationViewStates(workspace).forTab(conversationTabId)}
                  />
                </div>
                <div class="shrink-0 px-4 pt-1.5 pb-2.5" data-composer-dock>
                  <EditorInputCard
                    active={showChat}
                    class="mx-auto max-w-(--solus-reading-max)"
                    tabId={conversationTabId}
                    {paneId}
                    onAttachFile={() => onAttachFile(conversationTabId)}
                    onScreenshot={onScreenshot ? () => onScreenshot(conversationTabId) : null}
                  />
                </div>
              </div>
              {#if panes.active}
                <section bind:this={companion} tabindex="-1" aria-label={panes.active === "review" ? "Changes" : "Files"}
                  onfocusin={() => { if (panes.active) panes.focus = panes.active; }}
                  class="@container/pane relative {showPane ? 'flex' : 'hidden'} min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-l border-(--solus-container-border) focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-(--solus-accent)">
                  <SessionWindowPane {panes} tabId={conversationTabId} {paneId} {narrow} />
                </section>
              {/if}
            </div>
            {#if panes.terminalOpen && place && hasFolder}
              <div class="min-h-0 {showTerminal ? (soloTerminal ? 'flex-1' : 'h-[35%]') : 'hidden'}" onfocusin={() => { panes.focus = "terminal"; }}>
                {#if !hosts.get(place.serverId).me.may("host.admin")}
                  <p role="status" class="p-4">The host administrator can open a terminal here.</p>
                {:else}
                  {#await import("./SessionTerminal.svelte")}
                    <p role="status" class="p-4">Loading terminal…</p>
                  {:then module}
                    <module.default {panes} {place} visible={showTerminal} />
                  {/await}
                {/if}
              </div>
            {/if}
          {/key}
        {/if}
        {#snippet failed(error, retry)}
          <RouteLoadError {error} onRetry={retry} />
        {/snippet}
      </svelte:boundary>
    </main>
    {#if media}
      <MediaFileModal request={media} onclose={() => (media = null)} />
    {/if}
  </Tooltip.Provider>
</BitsConfig>
