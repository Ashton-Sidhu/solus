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
  import type { PrActivityTarget } from "./lib/activity-data";
  import SubmitReviewForm from "./SubmitReviewForm.svelte";
  import PrReviewDiff from "./PrReviewDiff.svelte";
  import { prReviewState } from "./lib/pr-review.store.svelte";
  import { accountStore } from "../../contexts/account/account.store.svelte";
  import PrDetailChrome from "./PrDetailChrome.svelte";
  import GithubConnectionRequired from "../prs/GithubConnectionRequired.svelte";
  import { prSurfaceError, type PrSurfaceError } from "../prs/lib/pr-surface-error";
  import PrIdentityLink from "./PrIdentityLink.svelte";
  import PrPanelHeader from "./PrPanelHeader.svelte";
  import PrOverflowMenu from "./PrOverflowMenu.svelte";
  import PrViewTabs from "./PrViewTabs.svelte";
  import PrReviewButton from "./PrReviewButton.svelte";
  import PrActionCapsule from "./PrActionCapsule.svelte";
  import { mergeReadiness, type MergeAction } from "./lib/merge-readiness";
  import { readsPendingWorkflowRuns } from "./lib/workflow-approval";
  import { isFailing, orderedChecks } from "../prs/lib/checks";
  import PrStackMenu from "./PrStackMenu.svelte";
  import PageComposer from "../page-composer/PageComposer.svelte";
  import LensSurface from "../review/LensSurface.svelte";
  import { reviewLensStore, type LensSubject } from "../review/review-lens.store.svelte";
  import { lensTabState } from "../review/lib/lens-surface";
  import { prLensAdapter, prLensSubject, prLensSubjectKey } from "./lib/pr-lens";
  import { setCodeHostMentions } from "../mentions/lib/code-host-mentions";
  import { githubMediaRepository } from "@solus/contracts/github-media";
  import { setGithubMediaLocation } from "../github-markdown/lib/github-media.svelte";
  import { prMentionAccounts, warmPrMentions } from "./lib/pr-mentions";
  import {
    buildPrChecksFixPrompt,
    buildPrCommentsFixPrompt,
    buildPrGuideSectionQuestionDraft,
    buildPrQuestionDraft,
    type PrFailingCheck,
    type PrFixFeedback,
  } from "./lib/pr-input-drafts";

  // Activity is provider-backed and available before checkout. Guide generation
  // and source actions prepare the PR worktree through shared domain state.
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
    /** Present when the review is mounted in the workspace pane router. */
    paneId?: PaneId;
    api: HostApi;
    serverId: string;
    /** PR identity, known from the click; `pr` once the worktree exists. */
    target: PrActivityTarget;
    /** Project context for provider reads and lazy checkout preparation. */
    targetCtx?: IpcContext | null;
    chatTabId?: string | null;
    onToggleMaximize?: () => void;
    maximized?: boolean;
    activeTab?: ContentTab;
    onActiveTabChange?: (tab: ContentTab) => void;
    headless?: boolean;
    /** Mounted as the detail panel of the pull requests page rather than as a
     *  route of its own. The list is still on screen beside it, so the way back
     *  and the way sideways are the page's, and the diff stays inside the panel
     *  instead of claiming the pane the list is sitting in. */
    embedded?: boolean;
    /** Embedded only: the panel is covering the list rather than sitting beside it. */
    fullScreen?: boolean;
    onToggleFullScreen?: () => void;
    /** How Esc and the close control get out. Defaults to leaving the review route. */
    onExit?: () => void;
    onUnresolvedCountChange?: (count: number) => void;
    onRefreshTarget?: () => Promise<void>;
    /** Show a layer of this pull request's stack; defaults to its review route. */
    onOpenPullRequest?: (number: number) => void;
  } = $props();

  const session = getWorkspaceContext();
  const pullRequests = getPullRequestsContext();
  const settings = getSettingsContext();
  const agentContext = getAgentContext();

  let preparingComposer = $state(false);
  // Sibling pull requests live in the *project*, not in this PR's worktree, so
  // stepping to one must resolve against the project scope the review was
  // opened from — `targetCtx` — rather than the checkout it is showing.
  const projectCtx = () => targetCtx ?? session.ctx;
  // DiffPanel still needs a tab id for its reusable session-oriented plumbing,
  // but this embedded PR diff is owned by the review worktree. Keep the id
  // stable for the lifetime of the review so starting related work cannot reset the
  // diff state, refresh turn snapshots, or subscribe it to a new transcript.
  const reviewTabId = untrack(() => chatTabId ?? session.activeTabId);
  const getApi = () => api;
  let surfaceError = $state<PrSurfaceError | null>(null);
  // Read from the store rather than mirrored here: the Activity tab writes every
  // lifecycle change through `applyDetail`, so the chrome around it follows
  // without a callback threading the value back up.
  // The project as one string. `projectCtx()` is a new object on every
  // session event, so the reads below key on this and not on the context.
  const projectScope = $derived(projectScopeOf(projectCtx().session));
  const reviewDetail = $derived(
    pullRequests.projects.at(serverId, projectScope)?.prFor(target.number) ?? null,
  );

  // The worktree open and the provider detail read fail through separate RPCs.
  // Probe the detail through the shared cache so every landing tab, including
  // Diff, can show the host-specific connection action when checkout cannot
  // start because this host has no GitHub credential. Read again only when
  // the pull request, the host, or the project changes.
  $effect(() => {
    const number = target.number;
    const host = serverId;
    const hostApi = api;
    void projectScope;
    untrack(() => {
      surfaceError = null;
      // The read lands in the store's index, which `reviewDetail` above reads —
      // this only has to notice the failure.
      void pullRequests.projects
        .get(hostApi, host, projectCtx())
        .get(number)
        .loadDetail()
        // GitHub's viewed marks have no change event, so an opening reads them
        // when the last read is not recent.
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

  // Everything about *this pull request's review* — threads, drafts, interdiff,
  // diff base — belongs to the PR, not to this component: the popped-out diff is
  // a second pane over the same review, and two `ReviewDrafts` over one
  // review-state file would silently diverge. See pr-review.store.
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

  // Provider reads stay on the project context. Source-dependent reads switch
  // to the checkout only after the action that needs it prepares one.
  const prCtx = () => review.ctx;
  const checkout = $derived(review.checkout);

  // The resolved worktree arrives after the surface mounts; hand it to the state
  // so everything gated on the checkout unblocks at once.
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
    // Provider detail refreshes can reveal a push before the route is reopened.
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
  // The guide's state for the ⋯ menu: this pane's own run while it has one,
  // else the store's answer from an earlier one.
  const guideStatus = $derived(
    visibleGuideStatus ??
      pullRequests.guides.statusFor(serverId, prCtx(), target.number),
  );
  const guideEmptyHint = $derived(reviewDetail?.changedFiles != null
    ? `${reviewDetail.changedFiles} files changed`
    : undefined);

  // The active content tab lives in the PR store so chrome outside this
  // component can react to it (see PrReviewSession.tab).
  type ContentTab = "activity" | "map" | "guide" | "lens" | "diff";
  // The host target enables Activity and Diff together. A cached guide can also
  // load then; only generation and other source actions need checkout.
  const sub = $derived(
    pr ? (activeTab ?? pullRequests.view.tab) : "activity",
  );


  // The Map tab reads the same effective patch as the Diff tab, so a
  // since-review checkpoint narrows both views together.
  const mapPatch = $derived(
    isSinceReviewMode ? (interdiff?.patch ?? "") : (review.diffPatch ?? ""),
  );
  const mapFiles = $derived(mapPatch ? parsePatchFileList(mapPatch) : []);

  const loadRepoFilesForMap = repoFileLoader(getApi, prCtx);

  // Threads, the interdiff and the draft comments all live on the shared review
  // state — the popped-out diff is another pane over this same review.
  const reviewThreads = $derived(review.threads);

  // `@` in every composer under this pane names a GitHub account, as on
  // GitHub. The people come from the pull request's store; the first `@`
  // reads the reviewers only when no surface has read them yet.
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
  setGithubMediaLocation(() => ({ serverId, repository: reviewDetail ? githubMediaRepository(reviewDetail.baseRepo) : undefined }));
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
  // Provider-backed, so this runs during the pending phase too — the threads are
  // part of the Activity timeline, not of the worktree.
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

  const interdiff = $derived(review.interdiff);
  const isSinceReviewMode = $derived(review.isSinceReviewMode);

  // ── Commit scope ──
  // While set, the Diff tab shows one commit's changes instead of the PR diff.
  const commitScope = $derived(review.commitScope);
  // PR sync keeps this pull request and its check runs fresh while the pane
  // is open. When it reports a new revision of the pull request, the threads
  // and the activity are read again.
  $effect(() => {
    const number = target.number;
    if (!projectScope) return;
    return untrack(() => pullRequests.checks.wantReview(api, serverId, projectCtx(), number));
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

  // The lens reads the same revision the guide does (docs/plans/review-lenses.md).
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
  let pageComposerRef: ReturnType<typeof PageComposer> | null = $state(null);
  let commentOpen = $state(false);
  let agentOpen = $state(false);
  // Comment from a view other than Activity goes to Activity first; the
  // composer opens once its feed has mounted and shows.
  let commentRequested = $state(false);
  let refreshingPr = $state(false);
  let submitEvent = $state<DraftReview["event"]>("COMMENT");

  async function refreshPr() {
    if (refreshingPr) return;
    refreshingPr = true;
    try {
      // The host shares its answers between clients, so clearing this client's
      // caches is not enough — tell it to forget before anything below re-reads.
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

  // A submitted review creates threads and flips the viewer's review state —
  // reload so the result is visible without a manual refresh. The feed's
  // refresh() covers reviewers and threads. If Activity has not mounted,
  // refresh the records the header uses directly.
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

  // Keep each visited tab mounted (DiffState / scroll / derived chains survive
  // toggles) and hide the inactive ones via display:none, per the Svelte perf rule.
  // Mount whichever tab we open on (Activity by default) so it renders without a
  // blank frame; the others mount lazily on first visit.
  let mountedGuide = $state(untrack(() => sub === "guide"));
  // Popped-out mode redirects the Diff tab to Activity + pane (effect below);
  // mounting the inline panel there would keep a full hidden duplicate of the
  // popped-out diff (a second CodeView and parsed patch) alive for the tab's life.
  // The action capsule and Activity use the same readiness. It also loads when the
  // pull request opens directly on Diff, Guide, Map, or Lens.
  const indexedPullRequest = $derived(
    pullRequests.projects.get(getApi(), serverId, prCtx()).get(target.number),
  );
  const readiness = $derived(
    reviewDetail
      ? mergeReadiness({
          detail: reviewDetail,
          checks: pullRequests.checks.summaryFor(serverId, projectCtx(), target.number),
          checksLoadFailed: pullRequests.checks.loadFailedFor(serverId, projectCtx()),
          unresolvedCount: review.unresolvedCount,
          approvedReviewCount: reviewDetail.reviewers?.filter((reviewer) => reviewer.state === "APPROVED").length,
          openedTime: formatTimeAgoFromTimestamp(new Date(reviewDetail.createdAt).getTime()),
          pendingWorkflowRuns: indexedPullRequest?.pendingWorkflowRuns,
        })
      : null,
  );
  // The workflow runs that wait for approval feed the status and the rail's
  // Checks. Read them again for each head: a push brings new runs that wait
  // again.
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
        orderedChecks(pullRequests.checks.summaryFor(serverId, prCtx(), target.number)).filter(isFailing),
      );
  }

  let mountedDiff = $state(untrack(() => sub === "diff" && (headless || embedded)));
  let mountedActivity = $state(untrack(() => sub === "activity"));
  let mountedMap = $state(untrack(() => sub === "map"));
  let mountedLens = $state(untrack(() => sub === "lens"));
  $effect(() => {
    if (sub === "lens") mountedLens = true;
    else if (sub === "guide") mountedGuide = true;
    else if (sub === "diff") { if (inlineDiff) mountedDiff = true; }
    else if (sub === "activity") mountedActivity = true;
    else if (sub === "map") mountedMap = true;
  });

  // The diff is a pane, not a tab. Reading a change is a two-handed job — the
  // conversation on one side, the code on the other — so Diff pops out beside
  // the review rather than replacing what you were reading. Review Mode
  // (headless) has no pane to pop into, and the embedded panel is already the
  // companion of the list; both keep the diff inline.
  const inlineDiff = $derived(headless || embedded);
  const diffPoppedOut = $derived(
    !inlineDiff && session.router.params("prDiff")?.number === target.number,
  );

  /** Put the left column on Activity — the conversation that belongs beside an
   *  open diff. */
  function showActivityColumn() {
    if (activeTab === undefined) pullRequests.view.tab = "activity";
    onActiveTabChange?.("activity");
    mountedActivity = true;
  }

  // A row whose verb was "Review" lands on the diff: honour that by popping it
  // out, with Activity behind it.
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
        // Reading a diff is a two-handed job: the change on the right, the
        // conversation about it on the left. Landing on the guide's empty state
        // beside a diff is the one pairing that says nothing, so opening the
        // change brings Activity with it.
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

  /** Comment writes to the conversation on Activity, so from another view it
   *  goes there first and opens the composer once the feed shows. */
  function openCommentComposer() {
    pageComposerRef?.foldComposer();
    if (sub === "activity" && activityFeedRef) {
      activityFeedRef.openCommentComposer();
      return;
    }
    commentRequested = true;
    select("activity");
  }

  // The feed mounts on its first visit, so a Comment that brought the reader
  // here waits for it.
  $effect(() => {
    if (!commentRequested || sub !== "activity" || !activityFeedRef) return;
    commentRequested = false;
    activityFeedRef.openCommentComposer();
  });


  // File chips in the Guide / threads in Activity open the change beside the
  // review and scroll it to the file, so the explanation stays on screen.
  let diffPanelRef: DiffPanel | null = $state(null);

  function jumpToDiff(
    path?: string,
    line?: number | null,
    side: "old" | "new" = "new",
  ) {
    if (!inlineDiff) {
      // A jump from the guide keeps the guide: you asked to see one file while
      // reading the narrative, not to leave it.
      session.prReview.openPrDiff(target.number, prCtx());
      // Usually asked for in the same tick the pane is opened, so the request is
      // parked on the shared state and consumed once the pane mounts.
      if (path) review.requestJump(path, line, side);
      requestInputFocus();
      return;
    }
    if (activeTab === undefined) pullRequests.view.tab = "diff";
    onActiveTabChange?.("diff");
    mountedDiff = true;
    if (path) {
      // First visit mounts the panel on this tick; navigate once it exists.
      void tick().then(() =>
        diffPanelRef?.navigateTo(path, line ?? undefined, side),
      );
    }
    requestInputFocus();
  }

  // A commit chip in Activity opens the change scoped to that commit — the
  // same surface as a file jump, narrowed to one commit's patch.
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

  // Checkout progress belongs to the PR surface that started it. One live toast
  // names each observable phase, then becomes the terminal ready/error result.
  // Only a prepared worktree is routed into the composer, so a failure leaves
  // the PR and its initiating action in place for a retry.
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
        // A surface beside the review, so the PR stays on screen while the
        // prompt is written.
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

  /** The docked composer's session opens at once and waits on the PR checkout
   *  behind a setup card in its own conversation; the prompt goes when the
   *  worktree is ready. */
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

  // Activity counts the conversation comments as well as the threads; until it
  // has mounted, the threads are what this pane knows.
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

  // The store shows each host write at once on the pull request every surface
  // reads, and takes it back if the host refuses.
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

  // The pull request names its own host page. It arrives with the detail read
  // above, which does not wait on checkout — so this is null only for the frame
  // before that lands, never for the length of a worktree fetch.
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

  // Esc is the only way out. It skips while a comment/text field is focused
  // (it owns its own keys) or the review popover is up (it owns Esc).
  function onWindowKeydown(e: KeyboardEvent) {
    if (headless || e.defaultPrevented || showSubmit) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (el.isContentEditable || el.closest("input, textarea"))) return;
    const key = e.key.toLowerCase();
    if (key === "escape") {
      e.preventDefault();
      // Full screen is a state you back out of before you leave the review —
      // unless it is the only state this surface has room for.
      if (embedded && fullScreen && onToggleFullScreen) onToggleFullScreen();
      else exit();
    }
  }

  // The chip agrees with the list's own grouping rather than inventing a second
  // vocabulary — a row filed under "Awaiting your review" says so here too.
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

<!-- The review's own controls, in the band's one pill between the number
     and ⋯ (PrOverflowMenu). -->
{#snippet reviewActions()}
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

<!-- The overflow both header shapes hand their occasional commands to: the
     branch name leads it, the tab's own commands sit under the rule. -->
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
    <!-- Activity reads through the project, not the resolved revision, so it
         mounts at once and fills in as its own reads land. The tabs below
         need the revision and wait for `pr`. -->
    <!-- A cached guide can load without checkout. Generation prepares one. -->
    {#if mountedGuide && pr}
      <div
        class="absolute inset-0 flex flex-col"
        class:hidden={sub !== "guide"}
      >
        <!-- Match the guide's reading gutters so the repository link starts
             on the same edge as the text. -->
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
    {#if mountedMap && pr}
      <div class="absolute inset-0 flex flex-col" class:hidden={sub !== "map"}>
        {#if !headless && !embedded}
          <!-- Same measure and gutters as the Guide masthead so the chrome row
               doesn't shift when switching tabs. -->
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
            <!-- Same root fallback as the Diff tab's projectPath: the PR
                 checkout when one exists, else the open project's checkout —
                 an approximation of the PR head's tree, but the repo shape is
                 what the overview needs. -->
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
        {#key target.number}
        <ActivityFeed
          bind:this={activityFeedRef}
          pr={target}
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
    <!-- The agent composer opens from the action capsule, and its panel takes
         the capsule's place at the foot, as the comment panel does. -->
    {#if pr && !headless}
      <PageComposer
        bind:this={pageComposerRef}
        bind:expanded={agentOpen}
        glyph={false}
        panelClass="right-auto left-1/2 -translate-x-1/2 origin-bottom"
        onOpen={() => activityFeedRef?.foldCommentComposer()}
        paneId={paneId ?? session.router.focusedPaneId}
        aim={{ withoutTask: true, serverId }}
        cwd={projectScopeOf(review.ctx.session) || undefined}
        sendFirstPrompt={sendAfterCheckout}
        destinationFixed
        {onAttachFile}
        {onScreenshot}
        label="Work with this pull request"
      />
    {/if}
    <!-- Comment, the pull request's move, and the agent, in one capsule at
         the foot of every view. Review Mode keeps its rail's move and its
         comment orb, so it has no capsule. -->
    {#if !headless}
      <PrActionCapsule
        number={target.number}
        pullRequest={indexedPullRequest}
        {readiness}
        onAgentAction={runCapsuleAgentAction}
        composerOpen={commentOpen || agentOpen}
        commentUnsent={activityFeedRef?.hasUnsentComment() ?? false}
        agentUnsent={pageComposerRef?.hasUnsentDraft() ?? false}
        onComment={openCommentComposer}
        onAgent={pr ? () => pageComposerRef?.open() : undefined}
      />
    {/if}
  </div>

</section>

