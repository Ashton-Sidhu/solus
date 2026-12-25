<script lang="ts">
  import { untrack } from "svelte";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { FileDiffMetadata } from "@pierre/diffs";
  import type { ReviewContext, ReviewGuideTarget, ReviewTarget } from "@solus/contracts/review";
  import { worktreeProjectRoot, type DiffComment, type DiffScope } from "@solus/contracts/types";
  import {
    getAgentContext,
    getSessionEnvironmentStore,
    getSettingsContext,
    getWorkspaceContext,
  } from "../../contexts";
  import type { ReviewView } from "../../contexts/workspace/routing/route-registry";
  import type { PaneId } from "../../contexts/workspace/routing/location";
  import { resolveReviewAgent } from "../../lib/reviewAgent";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import { addDiffComment, removeDiffComment, updateDiffComment } from "../../lib/diff-comments";
  import { useKeybinding } from "../../lib/keybindings/use-keybinding.svelte";
  import DiffPanel from "../diff/DiffPanel.svelte";
  import DiffHeatMap from "../diff/DiffHeatMap.svelte";
  import { repoFileLoader } from "../diff/lib/repo-file-loader";
  import { reviewScopeKind } from "../diff/lib/review-header";
  import GuideSurface from "./GuideSurface.svelte";
  import ReviewViewTabs from "./ReviewViewTabs.svelte";
  import { GuideLoader } from "./lib/guide-loader.svelte";
  import {
    branchGuideIdentity,
    prGuideIdentity,
    reviewGuideStore,
    type ReviewGuideIdentity,
  } from "./review-guide.store.svelte";
  import { guideEmptyHint, saveGuideComment } from "./lib/review-comments";
  import ReviewLoadingSurface from "./ReviewLoadingSurface.svelte";
  import LensSurface from "./LensSurface.svelte";
  import { reviewLensStore, type LensSubject } from "./review-lens.store.svelte";
  import { lensTabState } from "./lib/lens-surface";
  import { checkoutGit, checkoutPlace } from "../../contexts/workspace/run-location";
  import { publishCopyTarget } from "../ui/lib/pane-copy-target.svelte";
  import { ReviewRepository } from "./lib/review-repository.svelte";

  let {
    sourceTabId,
    paneId,
    view,
    onSelectView,
    scope,
    onSelectScope,
    target: requestedTarget,
    guideKeyOverride,
    checkoutRepoRoot,
    serverIdOverride,
    filePath,
    navigationRequestId,
    onClose,
    onToggleMaximize = null,
    maximized = false,
    initialSkeletonVisible = false,
  }: {
    sourceTabId: string;
    paneId?: PaneId;
    view: ReviewView;
    onSelectView: (view: ReviewView) => void;
    scope?: DiffScope;
    onSelectScope: (scope: DiffScope | undefined) => void;
    target?: ReviewGuideTarget;
    guideKeyOverride?: string;
    checkoutRepoRoot?: string;
    serverIdOverride?: string;
    filePath?: string;
    navigationRequestId?: number;
    onClose: () => void;
    onToggleMaximize?: (() => void) | null;
    maximized?: boolean;
    initialSkeletonVisible?: boolean;
  } = $props();

  const session = getWorkspaceContext();
  const environmentStore = getSessionEnvironmentStore();
  const settings = getSettingsContext();
  const agentContext = getAgentContext();

  const sourceSession = $derived(session.sessionFor(sourceTabId));
  const environment = $derived(environmentStore.environmentFor(session.runFor(sourceTabId)));
  const target = $derived(
    requestedTarget?.kind === "working-tree" && scope?.kind !== "working-tree" ? undefined : requestedTarget,
  );
  const targetPullRequest = $derived(target?.kind === "pr" ? target : null);
  const targetLabel = $derived(
    targetPullRequest
      ? `${targetPullRequest.owner}/${targetPullRequest.repo} PR #${targetPullRequest.number}`
      : undefined,
  );
  const getCtx = () => checkoutRepoRoot
    ? session.ctxForEnvironment(
        checkoutRepoRoot,
        {
          branch: targetLabel ?? null,
          targetBranch: targetPullRequest?.baseSha ?? "HEAD",
          repoRoot: checkoutRepoRoot,
          worktreePath: checkoutRepoRoot,
        },
        sourceTabId,
      )
    : session.ctxForEnvironment(environment.cwd, environment.checkout, sourceTabId);
  const getApi = () => serverIdOverride
    ? serverConnections.apiFor(serverIdOverride)
    : session.apiFor(sourceTabId);
  const getServerId = () => serverIdOverride ?? session.serverIdFor(sourceTabId);

  function selectView(next: ReviewView) {
    if (next !== view) onSelectView(next);
  }

  const repository = new ReviewRepository({
    workspace: session,
    getTabId: () => sourceTabId,
    isFixedCheckout: () => !!targetPullRequest || !!checkoutRepoRoot,
    getScope: () => scope,
    selectScope: (next) => onSelectScope(next),
    statusOf: (path) => environmentStore.statusFor(getServerId(), path),
  });
  const folderCheckout = $derived(repository.folderCheckout);
  const reviewCheckoutRoot = $derived(
    checkoutRepoRoot ?? folderCheckout?.path ?? environment.worktreePath ?? environment.repoRoot ?? environment.cwd ?? undefined,
  );
  $effect(() => repository.leaveMissingFolder());
  $effect(() => {
    if ((view !== "guide" && view !== "lens") || !folderCheckout) return;
    const workingDirectory = repository.repositories[0];
    if (workingDirectory) void untrack(() => repository.select(workingDirectory.path));
  });

  async function selectRepository(path: string) {
    if (view === "guide" || view === "lens") selectView("diff");
    await repository.select(path);
  }

  let reviewContext = $state<ReviewContext | null>(null);
  let hasResolvedReviewContext = $state(false);
  const branchScope = $derived<DiffScope | null>(
    !hasResolvedReviewContext
      ? null
      : reviewContext?.baseSha
        ? { kind: "pr", baseSha: reviewContext.baseSha }
        : { kind: "working-tree" },
  );
  let branchScopeError = $state<string | null>(null);
  $effect(() => {
    if (scope || target?.kind === "pr") return;
    if (!checkoutRepoRoot && !environment.repoRoot) return;
    const api = getApi();
    const ctx = getCtx();
    let current = true;
    void api
      .getReviewContext(ctx)
      .then((resolved) => {
        if (!current) return;
        reviewContext = resolved;
        hasResolvedReviewContext = true;
      })
      .catch((error) => {
        if (!current) return;
        branchScopeError = error instanceof Error ? error.message : String(error);
      });
    return () => {
      current = false;
    };
  });

  const targetDiffScope = $derived<DiffScope | null>(
    target?.kind === "pr" && target.baseSha
      ? { kind: "pr", baseSha: target.baseSha }
      : null,
  );
  const sessionScope = $derived(scope?.kind === "session" || scope?.kind === "turn");
  const hasGuide = $derived(!sessionScope && !folderCheckout);

  const guideIdentity = $derived.by((): ReviewGuideIdentity | null => {
    if (!hasGuide) return null;
    if (target?.kind === "pr") {
      return prGuideIdentity(checkoutRepoRoot ?? environment.repoRoot ?? environment.cwd ?? "", target);
    }
    if (target && guideKeyOverride) {
      return environment.repoRoot
        ? { repoRoot: worktreeProjectRoot(environment.repoRoot), key: guideKeyOverride, target }
        : null;
    }
    return branchGuideIdentity(environment);
  });
  const guideKey = $derived(guideIdentity?.key ?? "");

  let checkedRevision = $state<string | null>(null);
  const currentRevision = $derived(JSON.stringify([getServerId(), guideIdentity?.repoRoot, guideKey, targetPullRequest?.headSha, targetPullRequest?.baseSha]));
  const loader: GuideLoader = new GuideLoader({
    getApi,
    getServerId,
    getCtx,
    getKey: () => guideKey,
    getTarget: () => target,
    getCurrentRevision: () => target?.kind === "pr"
      ? guideStatus?.baseSha && !generating && checkedRevision === currentRevision
        ? { headSha: guideStatus.headSha, baseSha: guideStatus.baseSha }
        : target
      : reviewContext,
    getAgent: () => resolveReviewAgent(settings),
    getResolvedReviewContext: () => reviewContext,
    getHostPatch: (guideDiffScope) =>
      diffScope?.kind === "pr" &&
      diffScope.baseSha === guideDiffScope.baseSha
        ? diffPanelRef?.currentPatch() ?? ""
        : null,
  });
  const diffScope = $derived<DiffScope | null>(
    scope ?? targetDiffScope ?? (targetPullRequest
      ? loader.diffScope
      : !target && view !== "guide" ? { kind: "branch" } : branchScope),
  );

  const guideStatus = $derived(reviewGuideStore.statusFor(getServerId(), guideIdentity));
  const generating = $derived(
    guideStatus?.status === "queued" || guideStatus?.status === "generating",
  );
  const generationStatus = $derived(guideStatus?.status);
  $effect(() => {
    const identity = guideIdentity;
    const revision = currentRevision;
    const api = getApi();
    const serverId = getServerId();
    const context = getCtx();
    const request = target ?? "branch";
    if (!identity) return;
    let current = true;
    void untrack(() => reviewGuideStore.load(api, serverId, context, identity, request))
      .then(() => {
        if (current && !reviewGuideStore.loadErrorFor(serverId, identity)) checkedRevision = revision;
      });
    return () => { current = false; };
  });
  $effect(() => loader.trackProgress());

  $effect(() => {
    void guideKey;
    if (!guideKey) return;
    void untrack(() => loader.load(false, false)).catch(() => {});
  });

  let handledReadyAt = 0;
  $effect(() => {
    const status = guideStatus;
    const finished = status?.status === "ready"
      || (status?.status === "outdated" && !!status.generatedAt && status.generatedAt !== loader.guide?.generatedAt);
    if (!status || !finished || status.updatedAt === handledReadyAt) return;
    if (loader.loading) return;
    handledReadyAt = status.updatedAt;
    void loader.load(false, false).catch(() => {});
  });

  async function generateGuide() {
    const identity = guideIdentity;
    if (!identity || generating) return;
    toasts.info("Started generating the review guide");
    try {
      await reviewGuideStore.generate(getApi(), getServerId(), getCtx(), identity, {
        ...resolveReviewAgent(settings),
        ...(target ? { target } : { scope: "branch" }),
      });
    } catch (error) {
      toasts.error("Couldn't generate the review guide", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      requestInputFocus();
    }
  }

  async function cancelGuide() {
    try {
      await reviewGuideStore.cancel(getApi(), getCtx(), target ?? "branch");
    } catch (error) {
      toasts.error("Couldn't cancel the review guide", { description: String(error) });
    } finally {
      requestInputFocus();
    }
  }

  $effect(() => {
    if (view !== "guide" || !guideIdentity) return;
    reviewGuideStore.markOpened(getServerId(), guideIdentity);
  });

  const guideUnread = $derived(
    reviewGuideStore.indicatorStatusFor(getServerId(), guideIdentity)?.status === "ready",
  );
  const guideHeaderActions = $derived({
    present: !!loader.guide,
    stale: loader.stale,
    regenerating: loader.loading || generating,
    onRegenerate: () => {
      if (target?.kind === "pr") {
        void generateGuide();
        return;
      }
      toasts.info("Started generating the review guide");
      void loader.refresh().catch((error) => {
        toasts.error("Couldn't generate the review guide", {
          description: error instanceof Error ? error.message : String(error),
        });
      }).finally(() => requestInputFocus());
    },
  });

  const guideState = $derived<"absent" | "generating" | "unread" | "ready">(
    generating
      ? "generating"
      : guideUnread
        ? "unread"
        : loader.guide
          ? "ready"
          : "absent",
  );

  const lensTarget = $derived<ReviewTarget | null>(
    targetPullRequest ??
      (folderCheckout
        ? null
        : sessionScope
        ? sourceSession?.agentSessionId
          ? { kind: "session", sessionId: sourceSession.id }
          : null
        : { kind: "branch" }),
  );
  const lensScopeKey = $derived(
    checkoutRepoRoot ?? environment.worktreePath ?? environment.repoRoot ?? null,
  );
  const lensSubjectKey = $derived(
    lensTarget && lensScopeKey ? JSON.stringify([getServerId(), lensScopeKey, lensTarget]) : null,
  );
  const lensSubject = $derived.by((): LensSubject | null => {
    if (!lensSubjectKey) return null;
    return untrack(() =>
      lensTarget && lensScopeKey
        ? { api: getApi(), serverId: getServerId(), ctx: getCtx(), target: lensTarget, scopeKey: lensScopeKey }
        : null,
    );
  });
  $effect(() => {
    const subject = lensSubject;
    if (subject) void untrack(() => reviewLensStore.load(subject));
  });
  const lensState = $derived(
    lensTabState(
      reviewLensStore.entryFor(lensSubject)?.snapshot ?? null,
      reviewLensStore.isUnread(lensSubject),
    ),
  );

  const commentStore = {
    get comments(): DiffComment[] {
      return sourceSession?.diffComments ?? [];
    },
    add: (comment: DiffComment) => addDiffComment(sourceSession, comment),
    update: (id: string, text: string) =>
      updateDiffComment(sourceSession, id, text),
    remove: (id: string) => removeDiffComment(sourceSession, id),
  };

  let diffPanelRef: DiffPanel | null = $state(null);
  publishCopyTarget(() => {
    const path = diffPanelRef?.shownFilePath();
    return path ? { label: "File path", value: path } : null;
  });

  const loadRepoFilesForMap = repoFileLoader(getApi, getCtx);

  useKeybinding("review-pane.next-view", () => cycleView(1));
  useKeybinding("review-pane.prev-view", () => cycleView(-1));

  const viewOrder = $derived<ReviewView[]>(
    folderCheckout ? ["map", "diff"] : hasGuide ? ["map", "guide", "lens", "diff"] : ["map", "lens", "diff"],
  );
  function cycleView(direction: 1 | -1) {
    const index = viewOrder.indexOf(view);
    const next = (index + direction + viewOrder.length) % viewOrder.length;
    selectView(viewOrder[next]);
  }
</script>

{#snippet viewTabs()}
  <ReviewViewTabs showGuide={hasGuide} showLens={!folderCheckout} {view} {guideState} {lensState} onSelect={selectView} />
{/snippet}

{#snippet mapView(files: FileDiffMetadata[])}
  <DiffHeatMap
    {files}
    onOpenFile={(path) => diffPanelRef?.openFileFromMap(path)}
    repoRoot={reviewCheckoutRoot}
    loadRepoFiles={loadRepoFilesForMap}
  />
{/snippet}

{#snippet guideView(files: FileDiffMetadata[])}
  <GuideSurface
    {loader}
    comments={commentStore.comments}
    onCommentSave={(comment) => saveGuideComment(commentStore, comment)}
    onCommentDelete={(id) => commentStore.remove(id)}
    onFileJump={(path) => {
      selectView("diff");
      diffPanelRef?.navigateTo(path);
    }}
    emptyHint={guideEmptyHint(files.length)}
    generationStatus={generationStatus}
    generationEvent={guideStatus ?? undefined}
    unavailable={reviewGuideStore.reconnectingFor(getServerId()) || !!reviewGuideStore.loadErrorFor(getServerId(), guideIdentity)}
    onCancel={cancelGuide}
    onGenerate={generateGuide}
  />
{/snippet}

{#snippet lensView()}
  <LensSurface subject={lensSubject} active={view === "lens"} {sourceTabId} />
{/snippet}

{#if branchScopeError && !diffScope}
  <div class="flex h-full min-h-0 flex-col">
    <div class="workspace-titlebar h-(--solus-chrome-row-h,2.5rem) shrink-0" aria-hidden="true"></div>
    <div
      class="grid min-h-0 flex-1 place-items-center px-6 text-center text-xs text-destructive"
      role="alert"
    >
      {branchScopeError}
    </div>
  </div>
{:else if diffScope}
  <DiffPanel
    bind:this={diffPanelRef}
    tabId={sourceTabId}
    {paneId}
    {getCtx}
    {getApi}
    projectPath={checkoutRepoRoot ?? folderCheckout?.path ?? checkoutPlace(sourceSession?.run)?.path ?? environment.cwd ?? ""}
    workingTreePreviewRoot={reviewCheckoutRoot}
    worktreePath={checkoutRepoRoot ?? folderCheckout?.path ?? checkoutGit(sourceSession?.run)?.worktreePath ??
      environment.worktreePath ??
      environment.cwd ??
      undefined}
    worktreeBranch={targetLabel ?? folderCheckout?.branch ?? checkoutGit(sourceSession?.run)?.branch ??
      environment.branch ??
      ""}
    targetBranch={targetPullRequest?.baseSha?.slice(0, 7) ?? folderCheckout?.targetBranch ??
      checkoutGit(sourceSession?.run)?.targetBranch ??
      environment.targetBranch ??
      "HEAD"}
    isWorktree={folderCheckout ? folderCheckout.isWorktree : !targetPullRequest && environment.isolated}
    repositories={repository.repositories}
    repository={repository.chosen}
    onSelectRepository={selectRepository}
    reviewLabel={targetLabel}
    {onClose}
    initialScope={diffScope}
    reviewScope={targetPullRequest ? null : reviewScopeKind(scope)}
    onSelectScope={targetPullRequest ? undefined : onSelectScope}
    initialFilePath={filePath}
    {navigationRequestId}
    bind:view={() => view, selectView}
    {viewTabs}
    {mapView}
    guideView={hasGuide ? guideView : undefined}
    lensView={folderCheckout ? undefined : lensView}
    {onToggleMaximize}
    {maximized}
    guide={hasGuide ? guideHeaderActions : undefined}
    feedbackToNewSession={target?.kind === "pr"}
    feedbackSessionTarget={targetPullRequest && checkoutRepoRoot
      ? {
          workingDirectory: checkoutRepoRoot,
          gitContext: {
            branch: null,
            detachedHeadSha: targetPullRequest.headSha,
            targetBranch: targetPullRequest.baseSha ?? "HEAD",
            repoRoot: checkoutRepoRoot,
            worktreePath: checkoutRepoRoot,
          },
          serverId: getServerId(),
        }
      : undefined}
    {initialSkeletonVisible}
  />
{:else}

  <ReviewLoadingSurface {view} />
{/if}
