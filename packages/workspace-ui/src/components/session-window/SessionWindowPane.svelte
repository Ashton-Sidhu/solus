<script lang="ts">
  import { serverConnections } from "@solus/client-core/server-connections";
  import { getWorkspaceContext } from "../../contexts";
  import type { WindowPanes } from "../../contexts/workspace/session-windows/window-panes.svelte";
  import { KeybindingsContext, setKeybindingsContext } from "../../lib/keybindings/dispatcher.svelte";
  import { getOwnerWindow } from "../../lib/owner-window";
  import PaneChrome from "../ui/PaneChrome.svelte";
  import RouteLoadError from "../ui/RouteLoadError.svelte";

  let { panes, tabId, paneId, narrow }: { panes: WindowPanes; tabId: string; paneId: string; narrow: boolean } = $props();
  const workspace = getWorkspaceContext();
  const owner = getOwnerWindow();
  const keys = new KeybindingsContext();
  setKeybindingsContext(keys);
  $effect(() => keys.setOverrides(workspace.settings.keybindings));
  $effect(() => {
    if (panes.focus !== panes.active) return;
    const dispatch = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      keys.dispatch(event);
      if (event.defaultPrevented) event.stopPropagation();
    };
    owner.addEventListener("keydown", dispatch);
    return () => owner.removeEventListener("keydown", dispatch);
  });
  const close = () => panes.hidePane();
  const maximize = () => { panes.maximized = !panes.maximized; };
</script>

<svelte:boundary>
  {#if panes.active === "files" && panes.files}
    {@const files = panes.files}
    {#await import("../files/FilesPane.svelte")}
      <p role="status" class="p-4">Loading files…</p>
    {:then module}
      <module.default
        serverId={files.serverId}
        api={serverConnections.apiFor(files.serverId)}
        ctx={workspace.ctxForEnvironment(files.cwd, null, tabId)}
        positionScope={JSON.stringify([files.serverId, files.cwd, workspace.tabs[tabId]?.sessionId])}
        cwd={files.cwd}
        requestedFile={files}
        isDark={workspace.settings.isDark}
        bordered={false}
        onClose={close}
      />
    {/await}
    <PaneChrome onClose={close} onToggleMaximize={narrow ? undefined : maximize} maximized={panes.maximized} closeLabel="Close files" raised="soft" />
  {:else if panes.active === "review" && panes.review}
    {@const review = panes.review}
    {#await import("../review/ReviewSurface.svelte")}
      <p role="status" class="p-4">Loading changes…</p>
    {:then module}
      <module.default
        sourceTabId={tabId}
        {paneId}
        view={review.view ?? "diff"}
        onSelectView={(view) => panes.review = { ...review, view }}
        scope={review.scope}
        onSelectScope={(scope) => panes.selectScope(scope)}
        target={review.target}
        guideKeyOverride={review.guideKey}
        checkoutRepoRoot={review.cwd}
        serverIdOverride={review.serverId}
        filePath={review.filePath}
        navigationRequestId={review.filePath ? panes.navigationEpoch : undefined}
        initialSkeletonVisible
        onClose={close}
        onToggleMaximize={narrow ? null : maximize}
        maximized={panes.maximized}
      />
    {/await}
  {/if}
  {#snippet failed(error, retry)}
    <RouteLoadError {error} onRetry={retry} />
  {/snippet}
</svelte:boundary>
