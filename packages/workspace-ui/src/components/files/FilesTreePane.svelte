<script lang="ts">
  import { serverConnections } from "@solus/client-core/server-connections";
  import { getWorkspaceContext } from "../../contexts";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import { underStrip } from "../ui/lib/pane-strip";
  import PaneChrome from "../ui/PaneChrome.svelte";
  import FilesRouteSkeleton from "./FilesRouteSkeleton.svelte";

  let { params, paneId }: RouteSurfaceProps<"files"> = $props();

  const session = getWorkspaceContext();
  const pane = paneActions(() => paneId);
  const isUnderStrip = underStrip();
  const api = $derived(serverConnections.apiFor(params.serverId));
  const ownerTabId = $derived.by(() => {
    const tabId = params.sessionId && session.tabIdForSession(params.sessionId);
    return tabId && session.serverIdFor(tabId) === params.serverId ? tabId : undefined;
  });
  const positionScope = $derived(JSON.stringify([
    params.serverId, params.cwd,
    params.sessionId,
  ]));
  const ctx = $derived(session.ctxForEnvironment(params.cwd, null, ownerTabId));
</script>

{#await import("./FilesPane.svelte")}
  <FilesRouteSkeleton variant={params.path ? "editor" : "tree"} />
{:then filesModule}
  {@const FilesPane = filesModule.default}
  <FilesPane
    serverId={params.serverId}
    {api}
    {ctx}
    {positionScope}
    cwd={params.cwd}
    requestedFile={params}
    isDark={session.settings.isDark}
    bordered={!pane.isLeading && !isUnderStrip()}
    onOpenInNewTab={(path) => session.router.navigate({
      name: "files",
      params: { serverId: params.serverId, sessionId: params.sessionId, cwd: params.cwd, path },
    })}
    onClose={pane.close}
  />
{/await}
<PaneChrome
  onClose={pane.close}
  onToggleMaximize={pane.toggleMaximize}
  maximized={pane.maximized}
  closeLabel="Close files"
  raised="soft"
/>
