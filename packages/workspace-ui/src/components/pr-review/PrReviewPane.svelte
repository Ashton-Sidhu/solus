<script lang="ts">
  import DiffLoadingSkeleton from "../diff/DiffLoadingSkeleton.svelte";
  import { tick, untrack } from "svelte";
  import { projectScopeOf, type IpcContext } from "@solus/contracts/types";
  import type {
    DraftReview,
    PrCommit,
    PullRequest,
    PrReviewTarget,
    PrStateAction,
  } from "@solus/contracts/providers";
  import type { GuideDiffCommentSave } from "./guide/lib/guide-data";
  import {
    getPullRequestsContext,
    getWorkspaceContext,
    getSettingsContext,
    getAgentContext,
  } from "../../contexts";
  import { copyText, toasts } from "../../lib/toasts";
  import { formatTimeAgoFromTimestamp } from "../../lib/sessionUtils";
  import { resolveReviewAgent } from "../../lib/reviewAgent";
  import { requestInputFocus } from "../../lib/inputFocus";
  import type { HostApi } from "@solus/client-core/host-api";
  import { serverConnections } from "@solus/client-core/server-connections";
  import type { PaneId } from "../../contexts/workspace/routing/location";
  import type { PaneSurfaceProps } from "../ui/lib/pane-surface";
  import { localApi } from "@solus/client-core/local-api";
  import {
    useKeybinding,
    useScope,
  } from "../../lib/keybindings/use-keybinding.svelte";
  import GuideSurface from "../review/GuideSurface.svelte";
  import { PrGuideController } from "./lib/pr-guide-controller.svelte";
  import DiffPanel from "../diff/DiffPanel.svelte";
  import DiffHeatMap from "../diff/DiffHeatMap.svelte";
  import { repoFileLoader } from "../diff/lib/repo-file-loader";
  import { parsePatchFileList } from "../../lib/pierre-diff";
  import ActivityFeed from "./ActivityFeed.svelte";
  import PrCommentComposer from "./PrCommentComposer.svelte";
  import type { PrActivityTarget } from "./lib/activity-data";
  import { prCommentDraftKey, prCommentDrafts } from "./lib/pr-comment-drafts";
  import SubmitReviewForm from "./SubmitReviewForm.svelte";
  import PrReviewDiff from "./PrReviewDiff.svelte";
  import { publishCopyTarget } from "../ui/lib/pane-copy-target.svelte";
  import { prReviewState } from "./lib/pr-review.store.svelte";
  import { accountStore } from "../../contexts/account/account.store.svelte";
  import PrDetailChrome from "./PrDetailChrome.svelte";
  import GithubConnectionRequired from "../prs/GithubConnectionRequired.svelte";
  import { prSurfaceError, type PrSurfaceError } from "../prs/lib/pr-surface-error";
  import PrIdentityLink from "./PrIdentityLink.svelte";
  import PrPanelHeader from "./PrPanelHeader.svelte";
  import PrOverflowMenu from "./PrOverflowMenu.svelte";
  import PrViewTabs from "./PrViewTabs.svelte";
  import PrArtifactsTab from "./artifacts/PrArtifactsTab.svelte";
  import PrReviewButton from "./PrReviewButton.svelte";
  import { viewerMayApprove } from "@solus/contracts/pull-request-merge";
  import PrApproveAction from "./PrApproveAction.svelte";
  import PrActionCapsule from "./PrActionCapsule.svelte";
  import { mergeReadiness, type MergeAction } from "./lib/merge-readiness";
  import { readsPendingWorkflowRuns } from "./lib/workflow-approval";
  import { isFailing, orderedChecks } from "../prs/lib/checks";
  import PrStackMenu from "./PrStackMenu.svelte";
  import PrAgentReviewMenu from "./PrAgentReviewMenu.svelte";
  import SaveReviewButton from "./SaveReviewButton.svelte";
  import PageComposer from "../page-composer/PageComposer.svelte";
  import LensSurface from "../review/LensSurface.svelte";
  import { reviewLensStore, type LensSubject } from "../review/review-lens.store.svelte";
  import { lensTabState } from "../review/lib/lens-surface";
  import { prLensAdapter, prLensSubject, prLensSubjectKey } from "./lib/pr-lens";
  import { setCodeHostMentions } from "../mentions/lib/code-host-mentions";
  import { githubMediaRepository } from "@solus/contracts/github-media";
  import { setMarkdownImageContext } from "../conversation/lib/markdown-image";
  import { prMentionAccounts, warmPrMentions } from "./lib/pr-mentions";
  import {
    buildPrAgentReviewPrompt,
    buildPrChecksFixPrompt,
    buildPrCommentsFixPrompt,
    buildPrGuideSectionQuestionDraft,
    buildPrQuestionDraft,
    type PrFailingCheck,
    type PrFixFeedback,
  } from "./lib/pr-input-drafts";

  let {
    pr,
    paneId,
    api,
    serverId,
    target,
    targetCtx = null,
    chatTabId = null,
    onToggleMaximize,
    maximized = false,
    activeTab,
    onActiveTabChange,
    headless = false,
    embedded = false,
    fullScreen = false,
    onToggleFullScreen,
    onExit,
    onUnresolvedCountChange,
    onRefreshTarget,
    onOpenPullRequest,
    onAttachFile,
    onScreenshot,
  }: Pick<PaneSurfaceProps, "onAttachFile" | "onScreenshot"> & {
    pr: PrReviewTarget | null;
    paneId?: PaneId;
    api: HostApi;
    serverId: string;
    target: PrActivityTarget;
    targetCtx?: IpcContext | null;
    chatTabId?: string | null;
    onToggleMaximize?: () => void;
    maximized?: boolean;
    activeTab?: ContentTab;
    onActiveTabChange?: (tab: ContentTab) => void;
    headless?: boolean;
    embedded?: boolean;
    fullScreen?: boolean;
    onToggleFullScreen?: () => void;
    onExit?: () => void;
    onUnresolvedCountChange?: (count: number) => void;
    onRefreshTarget?: () => Promise<void>;
    onOpenPullRequest?: (number: number) => void;
  } = $props();

  const session = getWorkspaceContext();
  const pullRequests = getPullRequestsContext();
  const settings = getSettingsContext();
  const agentContext = getAgentContext();

  let preparingComposer = $state(false);
  const projectCtx = () => targetCtx ?? session.ctx;
  const reviewTabId = untrack(() => chatTabId ?? session.activeTabId);
  const getApi = () => api;
  let surfaceError = $state<PrSurfaceError | null>(null);
  const projectScope = $derived(projectScopeOf(projectCtx().session));
  const reviewDetail = $derived(
    pullRequests.projects.at(serverId, projectScope)?.prFor(target.number) ?? null,
  );
  const commentDraftKey = $derived(prCommentDraftKey(
    serverConnections.resolveId(serverId), projectCtx().session.organizationId ?? null,
    accountStore.state, target, reviewDetail?.baseRepo ?? (pr?.number === target.number ? pr : null),
  ));

  $effect(() => {
    const number = target.number;
    const host = serverId;
    const hostApi = api;
    void projectScope;
    untrack(() => {
      surfaceError = null;
      void pullRequests.projects
        .get(hostApi, host, projectCtx())
        .get(number)
        .loadDetail()
        .then((detail) => {
          if (detail.capabilities.viewedFiles) void detail.viewedFiles.load();
          if (!headless && detail.state === "open" && !activityFeedRef) {
            void detail.loadReviewers().catch(() => {});
          }
        })
        .catch((error) => {
          if (target.number === number) surfaceError = prSurfaceError(error);
        });
    });
  });

  const review = $derived(
    prReviewState(
      serverId,
      projectScopeOf((targetCtx ?? session.ctx).session),
      target.number,
      {
        getApi,
        fallbackCtx: () => targetCtx ?? session.ctx,
        draftViewerKey: () => {
          const account = accountStore.state;
          return JSON.stringify([
            projectCtx().session.organizationId,
            account.kind === "signed-in" ? [account.consoleUrl, account.identity.sub, account.signedInAt] : account.kind,
          ]);
        },
        ctxForDirectory: (path) => session.ctxForDirectory(path),
        threadSource: (ctx, number) => pullRequests.projects.get(api, serverId, ctx).get(number),
        loadDiff: (request) => api.prGetDiff(request),
        prepareCheckout: (ctx, target) => api.prPrepareCheckout(ctx, target),
        loadInterdiff: (ctx, target, force) =>
          pullRequests.projects.get(api, serverId, ctx).get(target.number).loadInterdiff(target, { force }),
        diffStats: (ctx, scope) =>
          api.diffStats(ctx, { scope }).then((f) => f.length),
        replyThread: (ctx, number, threadId, body) =>
          pullRequests.projects.get(api, serverId, ctx).get(number).replyToThread(threadId, body),
        resolveThread: (ctx, number, threadId, resolved) =>
          pullRequests.projects.get(api, serverId, ctx).get(number).setThreadResolved(threadId, resolved),
      },
    ),
  );

  const prCtx = () => review.ctx;
  const checkout = $derived(review.checkout);

  $effect(() => {
    review.setTarget(pr);
    if (pr) untrack(() => review.loadDiff());
  });

  const guide = new PrGuideController({
    getApi,
    getServerId: () => serverId,
    getCtx: projectCtx,
    getPr: () => pr,
    getAgent: () => resolveReviewAgent(settings),
  });
  const guideLoader = guide.loader;
  const guideEvent = $derived(guide.event);
  const visibleGuideStatus = $derived(guideEvent?.status === "ready" && guideLoader.stale ? "outdated" : guideEvent?.status);
  $effect(() => {
    const revision = pr;
    void reviewDetail?.headSha;
    void reviewDetail?.baseSha;
    const host = serverId;
    const automatic = settings.generatePrGuidesOnOpen;
    if (!revision || !host) return;
    void untrack(() => guide.load(automatic));
  });
  $effect(() => {
    const event = guideEvent;
    if (!event || guideLoader.loading) return;
    void untrack(() => guide.syncSaved(event));
  });
  const generateGuide = () => void guide.generate();
  const guideStatus = $derived(
    visibleGuideStatus ??
      pullRequests.guides.statusFor(serverId, prCtx(), target.number),
  );
  const guideEmptyHint = $derived(reviewDetail?.changedFiles != null
    ? `${reviewDetail.changedFiles} files changed`
    : undefined);

  type ContentTab = "activity" | "map" | "guide" | "lens" | "artifacts" | "diff";
  const sub = $derived(
    pr ? (activeTab ?? pullRequests.view.tab) : "activity",
  );
  publishCopyTarget(() => {
    if (headless) return null;
    return sub === "diff" && review.commitScope
      ? { label: "Commit SHA", value: review.commitScope.sha }
      : { label: "Pull request link", value: reviewDetail?.url || null };
  });


  const interdiff = $derived(review.interdiff);
  const isSinceReviewMode = $derived(review.isSinceReviewMode);
  const mapPatch = $derived(
    isSinceReviewMode ? (interdiff?.patch ?? "") : (review.diffPatch ?? ""),
  );
  const mapFiles = $derived(mapPatch ? parsePatchFileList(mapPatch) : []);

  const loadRepoFilesForMap = repoFileLoader(getApi, prCtx);

  const reviewThreads = $derived(review.threads);

  const mentionAccounts = $derived(
    reviewDetail
      ? prMentionAccounts({
          author: reviewDetail.author,
          authorAvatarUrl: reviewDetail.authorAvatarUrl,
          reviewers: reviewDetail.reviewers ?? [],
          threads: reviewThreads,
          candidates: reviewDetail.reviewerCandidates ?? [],
        })
      : [],
  );
  setMarkdownImageContext({
    cwd: () => undefined,
    serverId: () => serverId,
    ctx: () => prCtx(),
    api: () => getApi(),
    repository: () => (reviewDetail ? githubMediaRepository(reviewDetail.baseRepo) : undefined),
  });
  setCodeHostMentions({
    accounts: () => mentionAccounts,
    warm: () => {
      if (reviewDetail) warmPrMentions(reviewDetail);
    },
  });
  const threadsLoadFailed = $derived(review.threadsLoadFailed);
  function loadThreads(force = false) {
    review.loadThreads(force);
  }
  $effect(() => {
    void target.number;
    untrack(() => loadThreads());
  });
  $effect(() => {
    onUnresolvedCountChange?.(review.unresolvedCount);
  });

  function loadInterdiff(force = false) {
    review.loadInterdiff(force);
  }

  $effect(() => {
    void review.pr?.number;
    void review.pr?.baseSha;
    void review.pr?.headSha;
    untrack(() => loadInterdiff());
  });

  const commitScope = $derived(review.commitScope);
  $effect(() => {
    const number = target.number;
    if (!projectScope) return;
    return untrack(() => pullRequests.projects.want(api, serverId, projectCtx(), [{ kind: "review", number }]));
  });
  let reviewedRevision: string | null = null;
  $effect(() => {
    const revision = reviewDetail ? `${reviewDetail.number}:${reviewDetail.updatedAt}` : null;
    if (!revision || revision === reviewedRevision) return;
    const isFirstSight = reviewedRevision === null || !reviewedRevision.startsWith(`${reviewDetail?.number}:`);
    reviewedRevision = revision;
    if (isFirstSight) return;
    untrack(() => {
      loadThreads(true);
      if (activityFeedRef) activityFeedRef.refresh();
      else if (!headless && reviewDetail?.state === "open") {
        void reviewDetail.loadReviewers({ force: true }).catch(() => {});
      }
    });
  });

  const reviewDrafts = $derived(review.drafts);
  $effect(() => {
    const drafts = reviewDrafts;
    void untrack(() => drafts.load());
  });

  const diffComments = $derived(reviewDrafts.diffComments);
  const saveDiffComment = (c: GuideDiffCommentSave) => reviewDrafts.save(c);
  const removeDraft = (id: string) => reviewDrafts.remove(id);

  const lensSubjectKey = $derived(prLensSubjectKey(serverId, pr));
  const lensSubject = $derived.by((): LensSubject | null => {
    if (!lensSubjectKey) return null;
    return untrack(() => (pr ? prLensSubject(getApi(), serverId, projectCtx(), pr) : null));
  });
  $effect(() => {
    const subject = lensSubject;
    if (subject) void untrack(() => reviewLensStore.load(subject));
  });
  const lensState = $derived(
    lensTabState(reviewLensStore.entryFor(lensSubject)?.snapshot ?? null, reviewLensStore.isUnread(lensSubject)),
  );
  const lensPullRequest = $derived(prLensAdapter(review, reviewDetail ?? null));

  let showSubmit = $state(false);
  let activityFeedRef: ActivityFeed | null = $state(null);
  let commentComposerRef: PrCommentComposer | null = $state(null);
  let pageComposerRef: ReturnType<typeof PageComposer> | null = $state(null);
  let commentOpen = $state(false);
  let agentOpen = $state(false);
  let commentRequested = $state(false);
  let refreshingPr = $state(false);
  let submitEvent = $state<DraftReview["event"]>("COMMENT");

  async function refreshPr() {
    if (refreshingPr) return;
    refreshingPr = true;
    try {
      await pullRequests.projects.get(api, serverId, projectCtx()).refreshHost();
      if (activityFeedRef) {
        await activityFeedRef.refresh();
      } else {
        loadThreads(true);
        const detailRefresh = pullRequests.projects
          .get(api, serverId, projectCtx())
          .get(target.number)
          .loadDetail({ force: true })
          .then((detail) => detail.state === "open" ? detail.loadReviewers({ force: true }) : undefined);
        await Promise.all([detailRefresh, onRefreshTarget?.()]);
      }
      loadInterdiff(true);
      review.loadDiff(true);
    } catch (error) {
      toasts.error(`Couldn't refresh PR #${target.number}`, {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      refreshingPr = false;
      requestInputFocus();
    }
  }

  function onReviewSubmitted() {
    loadInterdiff(true);
    if (activityFeedRef) activityFeedRef.refresh();
    else {
      loadThreads(true);
      void indexedPullRequest.loadReviewers({ force: true }).catch(() => {});
    }
  }

  useScope("pr-review", { active: () => !headless });
  useKeybinding(
    "pr-review.approve",
    () => {
      submitEvent = "APPROVE";
      showSubmit = true;
    },
    {
      enabled: () =>
        !headless &&
        !showSubmit &&
        !!pr &&
        !!reviewDetail?.viewerPermissions.reviewVerdicts.includes("approve"),
    },
  );

  let mountedGuide = $state(untrack(() => sub === "guide"));
  const indexedPullRequest = $derived(
    pullRequests.projects.get(getApi(), serverId, prCtx()).get(target.number),
  );
  const readiness = $derived(
    reviewDetail
      ? mergeReadiness({
          detail: reviewDetail,
          checks: indexedPullRequest.checks,
          checksLoadFailed: indexedPullRequest.checksLoadFailed,
          unresolvedCount: review.unresolvedCount,
          approvedReviewCount: reviewDetail.reviewers?.filter((reviewer) => reviewer.state === "APPROVED").length,
          openedTime: formatTimeAgoFromTimestamp(new Date(reviewDetail.createdAt).getTime()),
          pendingWorkflowRuns: indexedPullRequest?.pendingWorkflowRuns,
        })
      : null,
  );
  $effect(() => {
    const target = indexedPullRequest;
    if (!target || !readsPendingWorkflowRuns(target)) return;
    void target.headSha;
    untrack(() => void target.loadPendingWorkflowRuns().catch(() => {}));
  });
  async function runCapsuleAgentAction(action: MergeAction): Promise<void> {
    if (action.kind === "resolve-conflicts")
      await session.prReview.startConflictResolverSession(
        { number: target.number, title: reviewDetail?.title ?? target.title },
        { ctx: prCtx() },
      );
    else if (action.kind === "fix-checks")
      await openFixChecks(
        orderedChecks(indexedPullRequest.checks).filter(isFailing),
      );
  }

  let mountedDiff = $state(untrack(() => sub === "diff" && (headless || embedded)));
  let mountedActivity = $state(untrack(() => sub === "activity"));
  let mountedMap = $state(untrack(() => sub === "map"));
  let mountedLens = $state(untrack(() => sub === "lens"));
  let mountedArtifacts = $state(untrack(() => sub === "artifacts"));
  $effect(() => {
    if (sub === "lens") mountedLens = true;
    else if (sub === "guide") mountedGuide = true;
    else if (sub === "diff") { if (inlineDiff) mountedDiff = true; }
    else if (sub === "activity") mountedActivity = true;
    else if (sub === "map") mountedMap = true;
    else if (sub === "artifacts") mountedArtifacts = true;
  });

  const inlineDiff = $derived(headless || embedded);
  const diffPoppedOut = $derived(
    !inlineDiff && session.router.params("prDiff")?.number === target.number,
  );

  function showActivityColumn() {
    if (activeTab === undefined) pullRequests.view.tab = "activity";
    onActiveTabChange?.("activity");
    mountedActivity = true;
  }

  $effect(() => {
    if (inlineDiff || pullRequests.view.tab !== "diff" || !pr) return;
    untrack(() => {
      showActivityColumn();
      session.prReview.openPrDiff(target.number, prCtx());
    });
  });

  function select(next: ContentTab) {
    if (next === "diff" && !inlineDiff) {
      if (diffPoppedOut) {
        session.prReview.closePrDiff();
      } else {
        showActivityColumn();
        session.prReview.openPrDiff(target.number, prCtx());
      }
      requestInputFocus();
      return;
    }
    if (activeTab === undefined) pullRequests.view.tab = next;
    onActiveTabChange?.(next);
    requestInputFocus();
  }

  function openCommentComposer() {
    pageComposerRef?.foldComposer();
    if (sub === "activity" && commentComposerRef) {
      commentComposerRef.openCommentComposer();
      return;
    }
    commentRequested = true;
    select("activity");
  }

  $effect(() => {
    if (!commentRequested || sub !== "activity" || !commentComposerRef) return;
    commentRequested = false;
    commentComposerRef.openCommentComposer();
  });


  let diffPanelRef: DiffPanel | null = $state(null);

  function jumpToDiff(
    path?: string,
    line?: number | null,
    side: "old" | "new" = "new",
  ) {
    if (!inlineDiff) {
      session.prReview.openPrDiff(target.number, prCtx());
      if (path) review.requestJump(path, line, side);
      requestInputFocus();
      return;
    }
    if (activeTab === undefined) pullRequests.view.tab = "diff";
    onActiveTabChange?.("diff");
    mountedDiff = true;
    if (path) {
      void tick().then(() =>
        diffPanelRef?.navigateTo(path, line ?? undefined, side),
      );
    }
    requestInputFocus();
  }

  function openCommitDiff(commit: PrCommit) {
    review.viewCommit(commit);
    if (!inlineDiff) {
      showActivityColumn();
      session.prReview.openPrDiff(target.number, prCtx());
    } else {
      if (activeTab === undefined) pullRequests.view.tab = "diff";
      onActiveTabChange?.("diff");
      mountedDiff = true;
    }
    requestInputFocus();
  }

  function clearCommitScope() {
    review.clearCommitScope();
    requestInputFocus();
  }

  type PrComposerIntent = "checkout" | "question" | "fix";

  async function openPreparedComposer(
    prompt: string | undefined,
    task: "new" | "none",
    intent: PrComposerIntent,
  ) {
    if (!pr) return;
    const hadCheckout = review.sourceContext !== null;
    const progress = toasts.progress(
      hadCheckout
        ? "Opening session composer…"
        : `Preparing PR #${target.number} worktree…`,
    );
    try {
      const sourceContext = await review.ensureCheckout();
      if (!hadCheckout) progress.update("Opening session composer…");
      session.prReview.openPrReviewDraft(sourceContext, {
        prompt,
        serverId,
        target: "companion",
        task,
      });
      progress.success(
        intent === "fix"
          ? "Fix composer ready"
          : intent === "question"
            ? "Question composer ready"
            : "PR composer ready",
        {
          description: `PR #${target.number} · ${sourceContext.branch}`,
        },
      );
    } catch (error) {
      progress.error(
        intent === "fix"
          ? "Couldn't prepare the fix checkout"
          : "Couldn't prepare the PR checkout",
        {
          description: error instanceof Error ? error.message : String(error),
        },
      );
    }
    requestInputFocus();
  }

  function sendAfterCheckout(tabId: string, text: string) {
    void session.prReview.sendAfterPrCheckout(tabId, text, {
      number: target.number,
      serverId,
      prepare: () => review.ensureCheckout(),
    });
  }

  async function openPrComposer(prompt?: string) {
    if (preparingComposer) return;
    preparingComposer = true;
    try {
      await openPreparedComposer(
        prompt,
        "none",
        prompt ? "question" : "checkout",
      );
    } finally {
      preparingComposer = false;
    }
  }

  async function openFixDraft(prompt: string) {
    await openPreparedComposer(prompt, "new", "fix");
  }

  async function openFixComments(feedback?: PrFixFeedback) {
    await openFixDraft(buildPrCommentsFixPrompt(target, feedback));
  }

  let activityFeedbackCount = $state<number | null>(null);
  const feedbackCount = $derived(activityFeedbackCount ?? review.unresolvedCount);
  let draftingCommentFixes = $state(false);

  async function draftCommentFixes() {
    if (draftingCommentFixes) return;
    draftingCommentFixes = true;
    try {
      await openFixComments();
    } finally {
      draftingCommentFixes = false;
    }
  }

  async function updateLifecycle(action: PrStateAction): Promise<void> {
    if (!reviewDetail) return;
    await indexedPullRequest.updateLifecycle(action, reviewDetail.headSha);
  }

  async function revertPullRequest(): Promise<void> {
    const revert = await indexedPullRequest.revert();
    const ctx = prCtx();
    toasts.success("Revert pull request opened", {
      description: `#${revert.number}`,
      action: {
        label: "Open",
        onAction: () =>
          void session.prReview.openPullRequest(
            { number: revert.number, url: revert.url },
            { ctx, serverId },
          ),
      },
    });
  }

  async function openFixChecks(checks: PrFailingCheck[]) {
    await openFixDraft(buildPrChecksFixPrompt(target, checks));
  }

  function exit() {
    if (onExit) onExit();
    else session.prReview.exitPrReview();
    requestInputFocus();
  }

  const summary = $derived(
    pullRequests.projects.at(serverId, projectScopeOf(projectCtx().session))?.prFor(target.number) ?? null,
  );
  const targetRepo = $derived(
    target.host && target.repo && (target.remoteOwner ?? target.owner)
      ? {
          host: target.host,
          owner: target.remoteOwner ?? target.owner ?? "",
          repo: target.repo,
        }
      : null,
  );

  const prUrl = $derived(reviewDetail?.url ?? null);

  function openPr() {
    if (prUrl) void localApi.openExternal(prUrl);
  }

  useKeybinding(
    "pr-review.copy-link",
    async () => {
      if (!prUrl) return;
      await copyText(prUrl);
      requestInputFocus();
    },
    { enabled: () => !headless && !!prUrl },
  );

  function onWindowKeydown(e: KeyboardEvent) {
    if (headless || e.defaultPrevented || showSubmit) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.querySelector("dialog:modal")) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (el.isContentEditable || el.closest("input, textarea"))) return;
    const key = e.key.toLowerCase();
    if (key === "escape") {
      e.preventDefault();
      if (embedded && fullScreen && onToggleFullScreen) onToggleFullScreen();
      else exit();
    }
  }

  const statusKey = $derived.by(() => {
    const item = summary;
    if (!item) return "open";
    if (item.state === "merged") return "merged";
    if (item.state === "closed") return "closed";
    if (item.draft) return "draft";
    if (item.needsMyReview) return "review";
    return "open";
  });
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#snippet agentReview()}
  <PrAgentReviewMenu
    {serverId}
    isUnsent={pageComposerRef?.hasUnsentDraft() ?? false}
    onRun={({ prompt, runsOn }) => pageComposerRef?.startOnModel(prompt, runsOn)}
    onCustom={() => pageComposerRef?.open()}
  />
{/snippet}

{#snippet detailMasthead()}
  <PrIdentityLink
    repo={targetRepo ? `${targetRepo.owner}/${targetRepo.repo}` : null}
    number={target.number}
    onOpenPage={prUrl ? openPr : undefined}
  />
{/snippet}

{#snippet viewTabs()}
  <PrViewTabs
    tab={sub === "diff" ? null : sub}
    diffOpen={embedded ? sub === "diff" : diffPoppedOut}
    guideStatus={visibleGuideStatus}
    {lensState}
    tabsDisabled={!pr}
    diffHint={embedded ? "Read the change" : "Open the change beside this review"}
    changeCounts={reviewDetail ?? undefined}
    home={embedded ? "band" : "toolbar"}
    onSelect={select}
  />
{/snippet}

{#snippet reviewActions()}
  {#if reviewDetail && pr && pr.number === reviewDetail.number && pr.headSha === reviewDetail.headSha && reviewDrafts.ready && viewerMayApprove(reviewDetail) && reviewDetail.canWriteGit}
    {@const hasDraft = reviewDrafts.drafts.length > 0 || !!reviewDrafts.summary.trim()}
    {#key JSON.stringify([serverId, reviewDetail.url, reviewDetail.viewer, reviewDetail.viewerApproval, pr.headSha, hasDraft])}
      <PrApproveAction
        detail={reviewDetail}
        baseSha={pr.baseSha}
        {hasDraft}
        finishReview={() => {
          submitEvent = "COMMENT";
          showSubmit = true;
        }}
        onSubmitted={onReviewSubmitted}
      />
    {/key}
  {/if}
  {@render reviewButton()}
  <PrStackMenu pullRequest={reviewDetail} {serverId} {projectCtx} onOpen={onOpenPullRequest} />
{/snippet}

{#snippet reviewButton()}
  {#if pr && reviewDetail?.state === "open" && reviewDetail.viewerPermissions.reviewVerdicts.length > 0}
    <PrReviewButton draftCount={reviewDrafts.drafts.length} bind:open={showSubmit}>
      {#snippet form()}
        {#key reviewDrafts}
          <SubmitReviewForm
            {pr}
            {reviewDrafts}
            submitReview={(review) =>
              pullRequests.projects.get(getApi(), serverId, prCtx()).get(pr.number).submitReview(review)}
            supportedVerdicts={reviewDetail?.capabilities.reviewVerdicts ?? ["comment"]}
            allowedVerdicts={reviewDetail?.viewerPermissions.reviewVerdicts ?? ["comment"]}
            bind:event={submitEvent}
            onClose={() => (showSubmit = false)}
            onSubmitted={onReviewSubmitted}
            onDraftFixes={openFixComments}
          />
        {/key}
      {/snippet}
    </PrReviewButton>
  {/if}
{/snippet}

{#snippet overflowMenu()}
  <PrOverflowMenu
    detail={reviewDetail}
    inHeader={!headless}
    number={embedded ? target.number : undefined}
    actions={reviewActions}
    hostName={target.host}
    headRef={pr?.headRef ?? summary?.headRef}
    {prUrl}
    onOpenPage={prUrl ? openPr : undefined}
    onRefresh={() => void refreshPr()}
    refreshing={refreshingPr}
    onCheckout={pr && !headless ? () => void openPrComposer() : undefined}
    checkoutBusy={preparingComposer}
    onAskQuestion={() => void openPrComposer(buildPrQuestionDraft(target))}
    askQuestionBusy={preparingComposer}
    onFixComments={feedbackCount > 0 ? () => void draftCommentFixes() : undefined}
    fixCommentsBusy={draftingCommentFixes}
    {guideStatus}
    onOpenGuide={sub === "guide" ? undefined : () => select("guide")}
    onGenerateGuide={reviewDetail?.state === "open" && !reviewDetail.draft
      ? generateGuide
      : undefined}
    onLifecycleAction={updateLifecycle}
    onRevert={revertPullRequest}
  />
{/snippet}

<section class="flex h-full min-h-0 flex-col bg-background">
  {#if embedded}
    <PrPanelHeader
      {fullScreen}
      {onToggleFullScreen}
      onClose={exit}
      tabs={viewTabs}
      menu={overflowMenu}
    />
  {:else if !headless}
    <PrDetailChrome
      number={target.number}
      {serverId}
      {projectCtx}
      onExit={exit}
      {onToggleMaximize}
      {maximized}
      tabs={viewTabs}
    >
      {#snippet toolbarActions()}
        {@render overflowMenu()}
      {/snippet}
    </PrDetailChrome>
  {/if}

  <div class="relative min-h-0 flex-1">
    {#if !pr && surfaceError?.kind === "github-auth"}
      <div class="absolute inset-0 z-10 grid place-items-center bg-background px-6">
        <GithubConnectionRequired {serverId} />
      </div>
    {/if}
    {#if mountedGuide && pr}
      <div
        class="absolute inset-0 flex flex-col"
        class:hidden={sub !== "guide"}
      >
        {#if !headless && !embedded}
          <div
            class="mx-auto w-full max-w-[92rem] pt-[clamp(20px,1.8cqi,32px)] pr-8 pl-14 2xl:max-w-[104rem]"
          >
            {@render detailMasthead()}
          </div>
        {/if}
        <GuideSurface
          loader={guideLoader}
          onFileJump={jumpToDiff}
          comments={diffComments}
          onCommentSave={reviewDrafts.ready && !guideLoader.stale ? saveDiffComment : undefined}
          onCommentDelete={reviewDrafts.ready && !guideLoader.stale ? removeDraft : undefined}
          onAsk={(section) => void openPrComposer(buildPrGuideSectionQuestionDraft(target, section))}
          meta={{
            repo: pr.repo,
            number: pr.number,
            baseRef: pr.baseRef,
            branch: pr.headRef,
          }}
          emptyHint={guideEmptyHint}
          generationEvent={guideEvent ?? undefined}
          unavailable={guide.unavailable}
          onCancel={() => void guide.cancel()}
          onGenerate={generateGuide}
          onAlwaysGenerate={settings.generatePrGuidesOnOpen
            ? undefined
            : () => {
                settings.setPersonal("generatePrGuidesOnOpen", true);
                generateGuide();
              }}
        />
      </div>
    {/if}
    {#if mountedLens && pr}
      <div class="absolute inset-0 flex flex-col" class:hidden={sub !== "lens"}>
        {#if !headless && !embedded}
          <div
            class="mx-auto w-full max-w-[92rem] pt-[clamp(20px,1.8cqi,32px)] pr-8 pl-14 2xl:max-w-[104rem]"
          >
            {@render detailMasthead()}
          </div>
        {/if}
        <div class="min-h-0 flex-1">
          <LensSurface
            subject={lensSubject}
            active={sub === "lens"}
            sourceTabId={reviewTabId ?? undefined}
            pullRequest={lensPullRequest}
          />
        </div>
      </div>
    {/if}
    {#if mountedArtifacts && pr}
      <div class="absolute inset-0 flex flex-col" class:hidden={sub !== "artifacts"}>
        {#if !headless && !embedded}
          <div
            class="mx-auto w-full max-w-[92rem] pt-[clamp(20px,1.8cqi,32px)] pr-8 pl-14 2xl:max-w-[104rem]"
          >
            {@render detailMasthead()}
          </div>
        {/if}
        <div class="min-h-0 flex-1">
          {#key indexedPullRequest}
            <PrArtifactsTab pullRequest={indexedPullRequest} active={sub === "artifacts"} />
          {/key}
        </div>
      </div>
    {/if}
    {#if mountedMap && pr}
      <div class="absolute inset-0 flex flex-col" class:hidden={sub !== "map"}>
        {#if !headless && !embedded}
          <div
            class="mx-auto w-full max-w-[92rem] pt-[clamp(20px,1.8cqi,32px)] pr-8 pl-14 2xl:max-w-[104rem]"
          >
            {@render detailMasthead()}
          </div>
        {/if}
        <div class="min-h-0 flex-1">
          {#if review.diffLoading && review.diffPatch === null}
            <DiffLoadingSkeleton variant="map" />
          {:else if review.diffError}
            <div class="grid h-full place-items-center px-6 text-center text-xs text-destructive" role="alert">
              {review.diffError}
            </div>
          {:else}
            <DiffHeatMap
              files={mapFiles}
              onOpenFile={(path) => jumpToDiff(path)}
              repoRoot={checkout?.worktreePath ??
                projectCtx().session.projectPath ??
                projectCtx().session.workingDirectory ??
                null}
              loadRepoFiles={loadRepoFilesForMap}
            />
          {/if}
        </div>
      </div>
    {/if}
    {#if mountedDiff && pr}
      <div class="absolute inset-0 flex flex-col" class:hidden={sub !== "diff"}>
        <PrReviewDiff
          {review} {pr} {reviewTabId} {paneId} {getApi} {headless}
          getCtx={prCtx}
          projectPath={projectScopeOf(projectCtx().session)}
          onClose={() => select("guide")}
          {clearCommitScope}
          bind:diffPanelRef
          viewedFiles={reviewDetail?.capabilities.viewedFiles ? reviewDetail.viewedFiles : null}
        />
      </div>
    {/if}
    {#if mountedActivity}
      <div class="absolute inset-0" class:hidden={sub !== "activity"}>
        {#key JSON.stringify([serverId, projectScope, target.number, commentDraftKey])}
        <ActivityFeed
          bind:this={activityFeedRef}
          bind:commentComposer={commentComposerRef}
          pr={target}
          {commentDraftKey}
          status={statusKey}
          threads={reviewThreads}
          threadsFailed={threadsLoadFailed}
          diffPatch={review.diffPatch}
          getCtx={prCtx}
          {getApi}
          {serverId}
          showIdentity={!embedded}
          artifactsEnabled={sub === "activity"}
          addressCommentsReady={!!pr && review.checkoutStatus !== "preparing"}
          onAddressComments={() => openFixComments()}
          onFixChecks={openFixChecks}
          onRefreshThreads={() => loadThreads(true)}
          {onRefreshTarget}
          onCommentComposerOpen={() => pageComposerRef?.foldComposer()}
          showCommentOrb={headless}
          bind:commentOpen
          {readiness}
          showRailPrimaryAction={headless}
          onFeedbackCount={(count) => (activityFeedbackCount = count)}
          menu={headless ? overflowMenu : undefined}
          onJump={jumpToDiff}
          onOpenCommit={openCommitDiff}
          masthead={headless || embedded ? undefined : detailMasthead}
        />
        {/key}
      </div>
    {/if}
    {#if pr && !headless}
      <PageComposer
        bind:this={pageComposerRef}
        bind:expanded={agentOpen}
        glyph={false}
        panelClass="right-auto left-1/2 -translate-x-1/2 origin-bottom"
        onOpen={() => commentComposerRef?.foldCommentComposer()}
        paneId={paneId ?? session.router.focusedPaneId}
        aim={{ withoutTask: true, serverId }}
        cwd={projectScopeOf(review.ctx.session) || undefined}
        sendFirstPrompt={(tabId, text) => sendAfterCheckout(tabId, buildPrAgentReviewPrompt(target, text))}
        destinationFixed
        {onAttachFile}
        {onScreenshot}
        label="Describe what to review"
      >
        {#snippet actions(draft)}<SaveReviewButton {draft} />{/snippet}
      </PageComposer>
    {/if}
    {#if !headless}
      <PrActionCapsule
        number={target.number}
        pullRequest={indexedPullRequest}
        {readiness}
        onAgentAction={runCapsuleAgentAction}
        composerOpen={commentOpen || agentOpen}
        commentUnsent={commentComposerRef?.hasUnsentComment() ??
          (commentDraftKey !== null && prCommentDrafts.get(commentDraftKey).trim().length > 0)}
        onComment={openCommentComposer}
        agentReview={pr ? agentReview : undefined}
      />
    {/if}
  </div>

</section>

