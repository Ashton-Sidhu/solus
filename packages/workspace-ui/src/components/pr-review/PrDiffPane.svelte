<script lang="ts">
  import { tick } from "svelte";
  import type { PrReviewTarget } from "@solus/contracts/providers";
  import { projectScopeOf } from "@solus/contracts/types";
  import { getPullRequestsContext, getWorkspaceContext } from "../../contexts";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import PaneChrome from "../ui/PaneChrome.svelte";
  import DiffPanel from "../diff/DiffPanel.svelte";
  import SinceReviewBar from "./SinceReviewBar.svelte";
  import { existingPrReviewState } from "./lib/pr-review.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { publishCopyTarget } from "../ui/lib/pane-copy-target.svelte";
  import ReviewLoadingSurface from "../review/ReviewLoadingSurface.svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { githubMediaRepository } from "@solus/contracts/github-media";
  import { setMarkdownImageContext } from "../conversation/lib/markdown-image";

  let { params, paneId }: RouteSurfaceProps<"prDiff"> = $props();

  const session = getWorkspaceContext();
  const pane = paneActions(() => paneId);

  const reviewServerId = $derived(
    session.router.params("prReview")?.serverId ?? params.serverId ?? null,
  );
  const review = $derived(
    reviewServerId
      ? existingPrReviewState(reviewServerId, params.cwd ?? "", params.number)
      : undefined,
  );
  const pr = $derived<PrReviewTarget | null>(review?.pr ?? null);
  const pullRequests = getPullRequestsContext();
  const detail = $derived(
    reviewServerId ? pullRequests.projects.at(reviewServerId, params.cwd ?? "")?.prFor(params.number) : null,
  );
  publishCopyTarget(() => review?.commitScope
    ? { label: "Commit SHA", value: review.commitScope.sha }
    : { label: "Pull request link", value: detail?.url || null });
  setMarkdownImageContext({
    cwd: () => undefined,
    serverId: () => reviewServerId ?? undefined,
    ctx: () => review?.ctx,
    api: () => (reviewServerId ? serverConnections.apiFor(reviewServerId) : undefined),
    repository: () => (pr ? githubMediaRepository(pr) : undefined),
  });
  const checkout = $derived(review?.checkout ?? null);

  const reviewTabId = $derived(`pr-diff-${params.number}`);

  let diffPanelRef: DiffPanel | null = $state(null);

  let consumedJump = $state(0);
  $effect(() => {
    const jump = review?.pendingJump;
    if (!jump || !pr || jump.epoch === consumedJump) return;
    consumedJump = jump.epoch;
    void tick().then(() => diffPanelRef?.navigateTo(jump.path, jump.line, jump.side));
  });

  function close() {
    session.prReview.closePrDiff();
    requestInputFocus();
  }
</script>

{#if review && pr}
  <div class="flex h-full min-h-0 flex-col">
    {#if review.hasReviewCheckpointNotice && review.interdiff}
      <SinceReviewBar
        result={review.interdiff}
        showingSince={review.isSinceReviewMode}
        onModeChange={(sinceReview) => {
          review.showingSinceReview = sinceReview;
          requestInputFocus();
        }}
      />
    {/if}
    <div class="min-h-0 flex-1">
      {#if review.commitScope ? review.commitDiffLoading && review.commitDiffPatch === null : review.diffLoading && review.diffPatch === null}
        <ReviewLoadingSurface view="diff" />
      {:else if review.commitScope ? review.commitDiffError : review.diffError}
        <div class="grid h-full place-items-center px-6 text-center text-xs text-destructive" role="alert">
          {review.commitScope ? review.commitDiffError : review.diffError}
        </div>
      {:else}
      <DiffPanel
        bind:this={diffPanelRef}
        tabId={reviewTabId}
        {paneId}
        getCtx={() => review.ctx}
        getApi={() => review.api}
        projectPath={checkout?.worktreePath ?? params.cwd ?? projectScopeOf(review.ctx.session)}
        worktreePath={checkout?.worktreePath}
        worktreeBranch={pr.headRef}
        targetBranch={pr.baseRef}
        isWorktree={!!checkout}
        onClose={close}
        embedded
        initialScope={review.diffScope}
        commentingDisabled={!!review.commitScope || !review.drafts.ready}
        commitSha={review.commitScope?.sha ?? null}
        onClearCommitScope={() => {
          review.clearCommitScope();
          requestInputFocus();
        }}
        patchOverride={review.commitScope
          ? (review.commitDiffPatch ?? "")
          : review.isSinceReviewMode
            ? (review.interdiff?.patch ?? "")
            : (review.diffPatch ?? "")}
        patchOverrideFileLoader={review.commitScope
          ? review.loadCommitDiffFiles
          : review.isSinceReviewMode
            ? undefined
            : review.loadDiffFiles}
        emptyState={review.commitScope
          ? {
              title: "No file changes in this commit",
              description: "This commit did not change any reviewable files.",
            }
          : review.isSinceReviewMode
            ? {
                title: "No patch changes since your review",
                description: "The PR head moved, but its effective patch stayed the same.",
              }
            : undefined}
        externalComments={review.commitScope ? [] : review.drafts.diffComments}
        onExternalCommentSave={(comment) => review.drafts.save(comment)}
        onExternalCommentDelete={(id) => review.drafts.remove(id)}
        reviewThreads={review.commitScope
          ? []
          : review.isSinceReviewMode
            ? review.sinceReviewThreads
            : review.threads}
        onThreadReply={(threadId, body) => review.replyToThread(threadId, body)}
        onThreadResolve={(threadId, resolved) => review.resolveThread(threadId, resolved)}
        viewedFiles={!review.commitScope && detail?.capabilities.viewedFiles ? detail.viewedFiles : null}
      />
      {/if}
    </div>
  </div>
{:else}
  <div class="flex h-full min-h-0 flex-col">
    <ReviewLoadingSurface view="diff" />
  </div>
{/if}

<PaneChrome
  onClose={close}
  onToggleMaximize={pane.toggleMaximize}
  maximized={pane.maximized}
  closeLabel="Close diff"
/>
