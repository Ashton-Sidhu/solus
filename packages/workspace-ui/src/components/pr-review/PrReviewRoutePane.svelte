<script lang="ts">
  import type { PrReviewTarget } from "@solus/contracts/providers";
  import { projectScopeOf } from "@solus/contracts/types";
  import { getWorkspaceContext } from "../../contexts";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import PrReviewPane from "./PrReviewPane.svelte";
  import { serverConnections } from "@solus/client-core/server-connections";

  let { params, paneId, onAttachFile, onScreenshot }: RouteSurfaceProps<"prReview"> = $props();

  const session = getWorkspaceContext();
  const pane = paneActions(() => paneId);
  const embedded = $derived(!pane.isLeading);
  const ref = $derived({ name: "prReview" as const, params });
  const pr = $derived(session.router.resolvedFor(ref));
  const routeCtx = $derived(
    params.cwd ? session.ctxForDirectory(params.cwd) : session.ctx,
  );
  const api = $derived(
    params.serverId
      ? serverConnections.apiFor(params.serverId)
      : session.apiForContext(routeCtx),
  );
  const serverId = $derived(
    params.serverId ?? session.serverIdForContext(routeCtx),
  );

  async function refreshTarget(): Promise<void> {
    const next = await session.pullRequests.projects.get(api, serverId, routeCtx).get(params.number).openReview();
    session.router.setResolved(ref, next);
  }

  const storeHeadSha = $derived(
    session.pullRequests.projects.at(serverId, projectScopeOf(routeCtx.session))?.prFor(params.number)?.headSha || null,
  );
  let askedForHeadSha: string | null = null;
  $effect(() => {
    const head = storeHeadSha;
    if (!pr || !head || head === pr.headSha || head === askedForHeadSha) return;
    askedForHeadSha = head;
    void refreshTarget().catch(() => {});
  });

  const chatTabId = $derived(
    session.tabOrder.find((tabId) => session.sessionFor(tabId)?.prReview?.number === params.number) ??
      null,
  );
</script>

<PrReviewPane
  {pr}
  {paneId}
  {onAttachFile}
  {onScreenshot}
  {api}
  {serverId}
  target={{ number: params.number, title: params.title ?? "" }}
  targetCtx={routeCtx}
  {chatTabId}
  maximized={pane.maximized}
  onToggleMaximize={pane.toggleMaximize}
  onRefreshTarget={refreshTarget}
  {embedded}
  fullScreen={pane.maximized}
  onToggleFullScreen={pane.toggleMaximize}
  onExit={embedded ? pane.close : undefined}
/>
