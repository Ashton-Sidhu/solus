<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { PrReviewTarget, RepoRef } from "@solus/contracts/providers";
  import type { IpcContext } from "@solus/contracts/types";
  import { getWorkspaceContext } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { prSurfaceError } from "./lib/pr-surface-error";
  import PrReviewPane from "../pr-review/PrReviewPane.svelte";
  import type { HostApi } from "@solus/client-core/host-api";

  let {
    number,
    api,
    serverId,
    ctx,
    title,
    baseRepo,
    fullScreen,
    onToggleFullScreen,
    onClose,
    onOpenPullRequest,
  }: {
    number: number;
    api: HostApi;
    serverId: string;
    ctx: IpcContext;
    title: string;
    baseRepo?: RepoRef;
    fullScreen: boolean;
    onToggleFullScreen?: () => void;
    onClose: () => void;
    onOpenPullRequest: (number: number) => void;
  } = $props();

  const session = getWorkspaceContext();

  let pr = $state<PrReviewTarget | null>(null);
  let destroyed = false;
  onDestroy(() => (destroyed = true));

  untrack(() => session.prReview.preparePrReview(number, { ctx, serverId }))
    .then(({ pr: target }) => (pr = target))
    .catch((error) => {
      if (destroyed || prSurfaceError(error).kind === "github-auth") return;
      toasts.error(`Couldn't open PR #${number}`, {
        description: error instanceof Error ? error.message : String(error),
      });
      onClose();
    });

  const host = $derived(baseRepo?.host);
  const remoteOwner = $derived(baseRepo?.owner);
  const repo = $derived(baseRepo?.repo);
  const target = $derived({ number, title, host, remoteOwner, repo });

  async function refreshTarget(): Promise<void> {
    pr = await session.pullRequests.projects.get(api, serverId, ctx).get(number).openReview();
  }

  const chatTabId = $derived(
    session.tabOrder.find(
      (tabId) => session.sessionFor(tabId)?.prReview?.number === number,
    ) ?? null,
  );
</script>

<PrReviewPane
  {pr}
  {api}
  {serverId}
  {target}
  targetCtx={ctx}
  {chatTabId}
  {fullScreen}
  {onToggleFullScreen}
  onExit={onClose}
  onRefreshTarget={refreshTarget}
  {onOpenPullRequest}
  embedded
/>
