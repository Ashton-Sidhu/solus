<script lang="ts">
  import PrReactionBar from "../prs/PrReactionBar.svelte";
  import { providePrReactions } from "../prs/lib/pr-reactions.svelte";
  import { tick, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import {
    ArrowUp as ArrowUpIcon,
    ChevronDown as CaretDownIcon,
    MessageSquareText as CommentIcon,
    Pen as PencilSimpleIcon,
    Reply as ReplyIcon,
    Tag as TagIcon,
    X as CloseIcon,
  } from "@lucide/svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import {
    FILTER_CHIP,
    FILTER_CHIP_OFF,
    FILTER_CHIP_ON,
  } from "../ui/list-page/filter-styles";
  import GithubMarkdown from '../github-markdown/GithubMarkdown.svelte';
  import { CommentPostingBar } from "../ui/comment-posting-bar";
  import FloatingComposer from "../ui/floating-composer/FloatingComposer.svelte";
  import PrDescriptionEditor from "./PrDescriptionEditor.svelte";
  import { projectScopeOf, type ChangedFileStat, type IpcContext } from "@solus/contracts/types";
  import type {
    ReviewThread,
    ReviewComment,
    PrCommentActivityItem,
    PrCommit,
    PrConversationItem,
    PrLabel,
    PrReviewer,
    PrReviewerCandidate,
    ProviderViewer,
  } from "@solus/contracts/providers";
  import { getPullRequestsContext, getWorkspaceContext } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { localApi } from "@solus/client-core/local-api";
  import type { HostApi } from "@solus/client-core/host-api";
  import type { CheckItem } from "@solus/contracts/checks-types";
  import { formatTimeAgoFromTimestamp } from "../../lib/sessionUtils";
  import { changeBreakdown } from "@solus/client-core/change-breakdown";
  import { changedFileTotals } from "../../lib/diff-stats";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { Skeleton } from "../ui/skeleton";
  import PrAvatar from "../prs/PrAvatar.svelte";
  import type {
    ActivityFilter,
    PrActivityDataSource,
    PrActivityTarget,
  } from "./lib/activity-data";
  import {
    buildActivityTimeline,
    filterActivityTimeline,
    visibleConversationCount,
  } from "./lib/activity-data";
  import {
    commentReplyTarget,
    quotedReplyBody,
    replyPreviewText,
    type CommentReplyTarget,
  } from "./lib/comment-reply";
  import PrActivityRail from "./PrActivityRail.svelte";
  import type { MergeAction, MergeReadiness } from "./lib/merge-readiness";
  import { isFailing, orderedChecks } from "../prs/lib/checks";
  import { observeContainerWidth } from "../../lib/pane-width";
  import { isRailFolded } from "./lib/rail-rows";
  import ActivityTimeline from "./ActivityTimeline.svelte";
  import { prArtifactsFrom, taskLinksToPr } from "./lib/pr-artifacts";
  import PrActions from "./PrActions.svelte";
  import PrStatusChip from "./PrStatusChip.svelte";
  import PrChangeFacts from "./PrChangeFacts.svelte";
  import PrIdentityLink from "./PrIdentityLink.svelte";
  import PrReviewerFacts from "./PrReviewerFacts.svelte";
  import LabelPicker from "../ui/labels/LabelPicker.svelte";
  import GithubConnectionRequired from "../prs/GithubConnectionRequired.svelte";
  import { prSurfaceError, type PrSurfaceError } from "../prs/lib/pr-surface-error";

  let {
    pr,
    status,
    threads,
    threadsFailed = false,
    diffPatch = null,
    addressCommentsReady = true,
    onAddressComments,
    onFixChecks,
    readiness,
    showRailPrimaryAction,
    onFeedbackCount,
    onJump,
    onOpenCommit,
    onRefreshThreads,
    onRefreshTarget,
    onCommentComposerOpen,
    getCtx,
    getApi,
    serverId,
    masthead,
    menu,
    showIdentity = true,
    artifactsEnabled = true,
    showCommentOrb = true,
    commentOpen = $bindable(false),
  }: {
    pr: PrActivityTarget;
    status: string;
    threads: ReviewThread[];
    threadsFailed?: boolean;
    diffPatch?: string | null;
    addressCommentsReady?: boolean;
    onAddressComments?: () => Promise<void>;
    onFixChecks?: (checks: CheckItem[]) => Promise<void>;
    readiness: MergeReadiness | null;
    showRailPrimaryAction: boolean;
    onFeedbackCount?: (count: number) => void;
    onJump?: (path: string, line: number | null) => void;
    onOpenCommit?: (commit: PrCommit) => void;
    onRefreshThreads?: () => void;
    onRefreshTarget?: () => Promise<void>;
    onCommentComposerOpen?: () => void;
    showCommentOrb?: boolean;
    commentOpen?: boolean;
    getCtx?: () => IpcContext;
    getApi: () => HostApi;
    serverId: string;
    masthead?: import("svelte").Snippet;
    menu?: import("svelte").Snippet;
    showIdentity?: boolean;
    artifactsEnabled?: boolean;
  } = $props();

  const session = getWorkspaceContext();
  const pullRequests = getPullRequestsContext();
  const feedCtx = (): IpcContext => getCtx?.() ?? session.ctx;
  const pullRequest = (number: number) =>
    pullRequests.projects.get(getApi(), serverId, feedCtx()).get(number);

  const detail = $derived(
    pullRequests.projects.at(serverId, projectScopeOf(feedCtx().session))?.prFor(pr.number) ?? null,
  );
  const reactions = providePrReactions();
  $effect(() =>
    reactions.follow(
      detail?.baseRepo ? { serverId, repo: detail.baseRepo, number: pr.number } : null,
    ),
  );
  let commits = $state<PrCommit[]>([]);
  let comments = $state<PrConversationItem[]>([]);
  let reviewers = $state<PrReviewer[]>([]);
  let reviewerCandidates = $state<PrReviewerCandidate[]>([]);
  let labelCandidates = $state<PrLabel[]>([]);
  let changedFiles = $state<ChangedFileStat[]>([]);
  let detailLoading = $state(true);
  let commitsLoading = $state(true);
  let commentsLoading = $state(true);
  let reviewersLoading = $state(true);
  let reviewerCandidatesLoading = $state(false);
  let reviewerMutation = $state<string | null>(null);
  let labelCandidatesLoading = $state(false);
  let filesLoading = $state(true);
  const failedLoads = new SvelteSet<PrActivityDataSource>();
  let loadError = $state<PrSurfaceError | null>(null);
  const timelineLoadFailed = $derived(
    failedLoads.has("commits") || failedLoads.has("comments") || threadsFailed,
  );

  let composer = $state("");
  let posting = $state(false);
  let commentBar = $state<ReturnType<typeof CommentPostingBar> | null>(null);
  let commentOrb = $state<ReturnType<typeof FloatingComposer> | null>(null);
  let replyTarget = $state<CommentReplyTarget | null>(null);
  const commentUnsent = $derived(composer.trim().length > 0 || replyTarget !== null);
  let scrollViewport = $state<HTMLElement | null>(null);

  let contentRowEl = $state<HTMLElement | null>(null);
  let contentRowWidth = $state(0);
  $effect(() => {
    if (!contentRowEl) return;
    return observeContainerWidth(contentRowEl, (width) => (contentRowWidth = width));
  });
  const railFolded = $derived(isRailFolded(contentRowWidth));
  let deletingCommentIds = $state(new SvelteSet<string>());
  let editing = $state(false);
  let titleDraft = $state("");
  let bodyDraft = $state("");
  let descriptionEditor = $state<PrDescriptionEditor | null>(null);
  let saving = $state(false);
  let titleInput = $state<HTMLInputElement | null>(null);
  let addressingComments = $state(false);
  let fixingCheckId = $state<string | null>(null);
  let viewer = $state<ProviderViewer | null>(null);
  const viewerLogin = $derived(viewer?.login ?? "");

  let filter = $state<ActivityFilter>("all");
  let unresolvedOnly = $state(false);

  const filterChips: { value: ActivityFilter; label: string }[] = [
    { value: "all", label: "All" },
    { value: "conversation", label: "Conversation" },
    { value: "commits", label: "Commits" },
  ];

  const filterLabel = $derived(
    unresolvedOnly
      ? "Unresolved"
      : (filterChips.find((chip) => chip.value === filter)?.label ?? "All"),
  );

  function selectFilter(value: string) {
    if (value === "unresolved") {
      unresolvedOnly = true;
      filter = "all";
    } else {
      const chip = filterChips.find((chip) => chip.value === value);
      if (!chip) return;
      filter = chip.value;
      unresolvedOnly = false;
    }
    requestInputFocus();
  }

  const openedAt = $derived(detail ? new Date(detail.createdAt).getTime() : null);
  const openedTime = $derived(
    openedAt ? formatTimeAgoFromTimestamp(openedAt) : null,
  );
  const updatedTime = $derived(
    detail ? formatTimeAgoFromTimestamp(new Date(detail.updatedAt).getTime()) : null,
  );
  const repoLabel = $derived(
    pr.repo ? (pr.remoteOwner ? `${pr.remoteOwner}/${pr.repo}` : pr.repo) : null,
  );
  const canRequestReviewers = $derived(
    !!detail?.capabilities.reviewerRequests && detail.viewerPermissions.requestReviewers,
  );
  const canManageLabels = $derived(
    !!detail?.capabilities.labelManagement && detail.viewerPermissions.manageLabels,
  );
  const canEditPullRequest = $derived(
    !!detail?.viewerPermissions.editPullRequest,
  );
  const prTitle = $derived(detail?.title || pr.title || "");
  const authorName = $derived(detail?.author ?? pr.owner ?? "");
  const authorAvatarUrl = $derived(
    detail?.authorAvatarUrl ?? pr.authorAvatarUrl ?? "",
  );
  const viewerAvatarUrl = $derived(
    viewer?.avatarUrl ??
      (viewerLogin && viewerLogin === authorName ? authorAvatarUrl : ""),
  );
  const diffStat = $derived(changedFileTotals(changedFiles));
  const diffBreakdown = $derived(changeBreakdown(changedFiles));

  const baseRef = $derived(pr.baseRef ?? detail?.baseRef ?? "");
  const headBranch = $derived(pr.headRef ?? detail?.headRef ?? "");
  const prUrl = $derived(detail?.url ?? null);
  const tasksOnPr = $derived(
    session.issuesStore.tasks.filter((task) =>
      taskLinksToPr(task.prLinks, session.issuesStore.get(task.id).serverId, serverId, prUrl),
    ),
  );
  const tasksOnPrIds = $derived(tasksOnPr.map((task) => task.id).join("\n"));
  $effect(() => {
    if (!artifactsEnabled || !tasksOnPrIds) return;
    const ids = tasksOnPrIds.split("\n");
    untrack(() => {
      for (const id of ids) {
        const task = session.issuesStore.get(id);
        if (!task.details) void task.loadDetails();
      }
    });
  });
  const artifacts = $derived(
    prArtifactsFrom(
      tasksOnPr.map((task) => ({
        taskId: task.id,
        taskTitle: task.title,
        links: session.issuesStore.get(task.id).details?.links ?? [],
      })),
    ),
  );
  const timeline = $derived(buildActivityTimeline(commits, threads, comments, artifacts));
  const visibleTimeline = $derived(
    filterActivityTimeline(timeline, filter, unresolvedOnly),
  );
  const timelineFiltered = $derived(filter !== "all" || unresolvedOnly);
  const timelineLoading = $derived(commitsLoading || commentsLoading);
  const checks = $derived(pullRequests.checks.summaryFor(serverId, feedCtx(), pr.number));
  const unresolvedCount = $derived(
    threads.reduce((count, thread) => count + (thread.isResolved ? 0 : 1), 0),
  );
  const feedbackCount = $derived(
    unresolvedCount + visibleConversationCount(comments),
  );
  $effect(() => {
    onFeedbackCount?.(feedbackCount);
  });

  function markLoadFailed(
    n: number,
    source: PrActivityDataSource,
    error: Parameters<typeof prSurfaceError>[0],
  ) {
    if (pr.number !== n) return;
    failedLoads.add(source);
    const mapped = prSurfaceError(error);
    if (mapped.kind === "github-auth" || !loadError) loadError = mapped;
  }

  function load(force = false) {
    const n = pr.number;
    const cached = force ? {} : pullRequest(n).cachedActivity();
    commits = cached.commits ?? [];
    comments = cached.comments ?? [];
    reviewers = cached.reviewers ?? [];
    reviewerCandidates = cached.reviewerCandidates ?? [];
    labelCandidates = [];
    changedFiles = cached.changedFiles ?? [];
    failedLoads.clear();
    loadError = null;
    filter = "all";
    unresolvedOnly = false;
    detailLoading = force || !pullRequests.projects.at(serverId, projectScopeOf(feedCtx().session))?.prFor(n);
    commitsLoading = !cached.commits;
    commentsLoading = !cached.comments;
    reviewersLoading = !cached.reviewers;
    reviewerCandidatesLoading = false;
    labelCandidatesLoading = false;
    filesLoading = !cached.changedFiles;
    if (!force && (commitsLoading || commentsLoading || reviewersLoading || filesLoading || detailLoading)) {
      void pullRequest(n).restoreActivity().then((kept) => {
        if (pr.number !== n) return;
        if (kept.detail) detailLoading = false;
        if (kept.commits && commitsLoading) {
          commits = kept.commits;
          commitsLoading = false;
        }
        if (kept.comments && commentsLoading) {
          comments = kept.comments;
          commentsLoading = false;
        }
        if (kept.reviewers && reviewersLoading) {
          reviewers = kept.reviewers;
          reviewersLoading = false;
        }
        if (kept.changedFiles && filesLoading) {
          changedFiles = kept.changedFiles;
          filesLoading = false;
        }
      });
    }

    pullRequests.projects
      .get(getApi(), serverId, feedCtx())
      .loadViewer()
      .then((profile) => (viewer = profile))
      .catch(() => {});
    void pullRequests.checks
      .load(getApi(), serverId, feedCtx(), [n])
      .catch(() => {});
    pullRequest(n)
      .loadDetail({ force })
      .then((d) => {
        if (
          pr.number === n &&
          (!d.capabilities.reviewerCandidates ||
            !d.viewerPermissions.requestReviewers)
        ) reviewerCandidates = [];
      })
      .catch((error) => {
        markLoadFailed(n, "details", error);
      })
      .finally(() => {
        if (pr.number === n) detailLoading = false;
      });
    pullRequest(n)
      .loadCommits({ force })
      .then((c) => {
        if (pr.number === n) {
          commits = c;
        }
      })
      .catch((error) => markLoadFailed(n, "commits", error))
      .finally(() => {
        if (pr.number === n) commitsLoading = false;
      });
    pullRequest(n)
      .loadComments({ force })
      .then((c) => {
        if (pr.number === n) {
          comments = c;
        }
      })
      .catch((error) => markLoadFailed(n, "comments", error))
      .finally(() => {
        if (pr.number === n) commentsLoading = false;
      });
    pullRequest(n)
      .loadReviewers({ force })
      .then((r) => {
        if (pr.number === n) {
          reviewers = r;
        }
      })
      .catch((error) => markLoadFailed(n, "reviewers", error))
      .finally(() => {
        if (pr.number === n) reviewersLoading = false;
      });
    loadChangedFiles(n, force);
  }

  function loadReviewerCandidates(n: number, force = false) {
    if (reviewerCandidatesLoading) return;
    reviewerCandidatesLoading = true;
    pullRequest(n)
      .loadReviewerCandidates({ force })
      .then((candidates) => {
        if (pr.number === n) reviewerCandidates = candidates;
      })
      .catch((error) => markLoadFailed(n, "reviewer-candidates", error))
      .finally(() => {
        if (pr.number === n) reviewerCandidatesLoading = false;
      });
  }

  function openReviewerMenu(): void {
    loadReviewerCandidates(pr.number);
  }

  function openLabelMenu(): void {
    if (labelCandidatesLoading || labelCandidates.length > 0) return;
    const number = pr.number;
    labelCandidatesLoading = true;
    pullRequest(number)
      .loadLabelCandidates()
      .then((candidates) => {
        if (pr.number === number) {
          labelCandidates = candidates;
          failedLoads.delete("label-candidates");
        }
      })
      .catch((error) => markLoadFailed(number, "label-candidates", error))
      .finally(() => {
        if (pr.number === number) labelCandidatesLoading = false;
      });
  }

  async function setLabels(names: string[]): Promise<void> {
    try {
      await pullRequest(pr.number).setLabels(names);
    } catch (error) {
      toasts.error("Couldn’t update labels", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async function requestReviewer(login: string): Promise<void> {
    if (reviewerMutation) return;
    reviewerMutation = login;
    try {
      reviewers = await pullRequest(pr.number).requestReviewers([login]);
      toasts.success(`Requested a review from ${login}`);
    } catch (error) {
      toasts.error("Couldn't request the reviewer", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      reviewerMutation = null;
      requestInputFocus();
    }
  }

  async function removeReviewer(reviewerId: string, kind: 'user' | 'team' = 'user'): Promise<void> {
    if (reviewerMutation) return;
    reviewerMutation = kind === 'team' ? `team:${reviewerId}` : reviewerId;
    try {
      reviewers = await pullRequest(pr.number).removeRequestedReviewer(reviewerId, kind);
      if (kind === 'team') {
        reviewerCandidates = reviewerCandidates.filter((candidate) =>
          candidate.kind !== 'team' || candidate.slug !== reviewerId,
        );
      }
      toasts.success(`Removed ${reviewerId} from requested reviewers`);
    } catch (error) {
      toasts.error("Couldn't remove the reviewer", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      reviewerMutation = null;
      requestInputFocus();
    }
  }

  function loadChangedFiles(n: number, force = false) {
    pullRequest(n)
      .loadChangedFiles({ force })
      .then((f) => {
        if (pr.number === n) {
          changedFiles = f;
        }
      })
      .catch((error) => {
        markLoadFailed(n, "changed-files", error);
      })
      .finally(() => {
        if (pr.number === n) filesLoading = false;
      });
  }

  export async function refresh(): Promise<void> {
    load(true);
    onRefreshThreads?.();
    const targetRefresh = onRefreshTarget?.();
    if (targetRefresh) {
      await targetRefresh.catch((error) => markLoadFailed(pr.number, "details", error));
    }
  }

  load();

  function replyToThread(threadId: string, body: string): Promise<ReviewComment> {
    return pullRequest(pr.number).replyToThread(threadId, body);
  }

  function resolveThread(threadId: string, resolved: boolean): Promise<void> {
    return pullRequest(pr.number).setThreadResolved(threadId, resolved);
  }

  async function replyToComment(comment: PrCommentActivityItem) {
    replyTarget = commentReplyTarget(comment);
    onCommentComposerOpen?.();
    if (commentOpen) {
      await tick();
      commentBar?.focus();
    } else {
      commentOpen = true;
    }
  }

  export function foldCommentComposer() {
    if (commentOpen) void commentOrb?.fold(false);
  }

  export function openCommentComposer() {
    if (commentOpen) commentBar?.focus();
    else commentOrb?.open();
  }

  export function hasUnsentComment(): boolean {
    return commentUnsent;
  }

  function cancelReply() {
    replyTarget = null;
    commentBar?.focus();
  }

  async function postComment(body: string) {
    if (posting) return;
    posting = true;
    let commentCreated = false;
    try {
      const n = pr.number;
      await pullRequest(n).addComment(
        replyTarget ? quotedReplyBody(replyTarget, body) : body,
      );
      commentCreated = true;
      composer = "";
      replyTarget = null;
      void commentOrb?.fold();
      const serverComments = await pullRequest(n).loadComments();
      if (pr.number === n) {
        comments = serverComments;
        filter = "all";
        unresolvedOnly = false;
        await tick();
        scrollViewport?.scrollTo({ top: scrollViewport.scrollHeight });
      }
    } catch (err) {
      toasts.error(
        commentCreated
          ? `Comment posted, but activity couldn't refresh: ${err instanceof Error ? err.message : String(err)}`
          : `Couldn't post comment: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      posting = false;
      requestInputFocus();
    }
  }

  async function deleteComment(commentId: string) {
    if (deletingCommentIds.has(commentId)) return;
    deletingCommentIds.add(commentId);
    try {
      const n = pr.number;
      await pullRequest(n).deleteComment(commentId);
      const serverComments = await pullRequest(n).loadComments();
      if (pr.number === n) comments = serverComments;
    } catch (err) {
      toasts.error("Couldn't delete comment", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      deletingCommentIds.delete(commentId);
    }
  }

  async function beginEditing() {
    if (!detail) return;
    titleDraft = prTitle;
    bodyDraft = detail.body;
    editing = true;
    await tick();
    titleInput?.focus();
    titleInput?.select();
  }

  function cancelEditing() {
    editing = false;
    requestInputFocus();
  }

  async function savePullRequest() {
    const title = titleDraft.trim();
    if (!detail || !title || saving) return;
    const body = descriptionEditor?.getCurrentMarkdown() ?? bodyDraft;
    saving = true;
    try {
      await pullRequest(pr.number).update({ title, body });
      editing = false;
      toasts.success("Pull request updated");
    } catch (err) {
      toasts.error("Couldn't update pull request", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      saving = false;
      requestInputFocus();
    }
  }

  async function addressComments() {
    if (!onAddressComments || !addressCommentsReady || addressingComments) return;
    addressingComments = true;
    try {
      await onAddressComments();
    } catch (err) {
      toasts.error("Couldn't draft fixes", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      addressingComments = false;
      requestInputFocus();
    }
  }

  async function fixCheck(check: CheckItem) {
    if (!onFixChecks || fixingCheckId) return;
    fixingCheckId = check.id;
    try {
      await onFixChecks([check]);
    } catch (err) {
      toasts.error("Couldn't draft fixes", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      fixingCheckId = null;
      requestInputFocus();
    }
  }

  async function runAgentAction(action: MergeAction): Promise<void> {
    if (action.kind === "resolve-conflicts")
      await session.prReview.startConflictResolverSession(
        { number: pr.number, title: prTitle },
        { ctx: feedCtx() },
      );
    else if (action.kind === "fix-checks")
      await onFixChecks?.(orderedChecks(checks).filter(isFailing));
  }

  function jumpToFile(path: string, line: number | null = null) {
    onJump?.(path, line);
    requestInputFocus();
  }

  function openPr() {
    if (!prUrl) return;
    void localApi.openExternal(prUrl);
    requestInputFocus();
  }
</script>

<div class="relative flex h-full min-h-0 flex-col bg-background">
<div bind:this={scrollViewport} class="min-h-0 flex-1 overflow-y-auto bg-background">
    {#if loadError?.kind === "github-auth"}
      <div
        class="mx-auto w-full max-w-[1386px] px-[52px] pt-6"
      >
        <GithubConnectionRequired {serverId} />
      </div>
    {/if}
    {#if masthead}
      <div
        class="mx-auto w-full max-w-[1386px] px-[52px] pt-[38px]"
      >
        {@render masthead()}
      </div>
    {/if}
    <div
      bind:this={contentRowEl}
      class="@container mx-auto flex w-full max-w-[1386px] flex-wrap items-start gap-14 px-[52px] pb-20 {masthead
        ? 'pt-3.5'
        : 'pt-[38px]'} {masthead
        ? ''
        : ''}"
    >

      <main
        class="flex min-w-0 max-w-[896px] flex-[1_1_520px] flex-col text-chrome-dense"
      >
        <header>
          {#if showIdentity && !masthead}
            <PrIdentityLink
              repo={repoLabel}
              number={pr.number}
              onOpenPage={prUrl ? openPr : undefined}
            />
          {/if}

          {#if editing}
            <Input
              bind:this={titleInput}
              bind:value={titleDraft}
              class="{showIdentity && !masthead
                ? 'mt-2'
                : ''} h-auto w-full rounded-none border-0 bg-transparent! p-0 text-2xl leading-[1.25] font-semibold tracking-[-0.02em] outline-none shadow-none focus-visible:ring-0 dark:bg-transparent!"
              aria-label="Pull request title"
              onkeydown={(event) => {
                if (event.key === "Escape") cancelEditing();
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  void savePullRequest();
                }
              }}
            />
          {:else if prTitle}

            <h1
              class="{showIdentity && !masthead
                ? 'mt-2'
                : ''} text-2xl leading-[1.25] font-semibold tracking-[-0.02em] text-pretty"
            >
              {prTitle}
            </h1>
          {:else}
            <Skeleton
              class="{showIdentity && !masthead
                ? 'mt-2'
                : ''} h-[30px] w-2/3 max-w-[560px] rounded-lg bg-muted"
            />
          {/if}

          <div
            class="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-2 text-muted-foreground"
          >
            <PrStatusChip {status} />
            <span class="flex min-w-0 items-center gap-2">
              <PrAvatar
                name={authorName}
                url={authorAvatarUrl}
                size="size-5 text-xs"
              />
              <span class="truncate font-medium text-foreground">{authorName}</span>
              {#if updatedTime}
                <span class="opacity-40" aria-hidden="true">·</span>
                <span class="shrink-0">updated {updatedTime}</span>
              {:else if openedTime}
                <span class="opacity-40" aria-hidden="true">·</span>
                <span class="shrink-0">opened {openedTime}</span>
              {/if}
            </span>
            {#if detail && !editing}
              <span class="flex-1"></span>
              {#if canEditPullRequest}
                <Button
                  type="button"
                  variant="ghost"
                  class="h-7 cursor-pointer gap-1.5 rounded-lg px-2.5 text-xs text-muted-foreground hover:text-foreground"
                  title="Edit pull request title and description"
                  onclick={beginEditing}
                >
                  <PencilSimpleIcon size={12} />
                  Edit
                </Button>
              {/if}
              {#if railFolded && menu}
                {@render menu()}
              {/if}
            {/if}
          </div>

          <div class="mt-4">
            <PrChangeFacts
              leading={detail ? leadingFacts : undefined}
              {headBranch}
              {baseRef}
              {filesLoading}
              additions={diffStat.additions}
              deletions={diffStat.deletions}
              breakdown={diffBreakdown}
            />
          </div>

        </header>

        {#if editing}
          <div class="mt-8">
            <PrDescriptionEditor
              bind:this={descriptionEditor}
              value={bodyDraft}
              onValueChange={(markdown) => (bodyDraft = markdown)}
            />
            <div class="mt-3 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                class="h-8 cursor-pointer rounded-lg px-3 text-sm text-muted-foreground"
                onclick={cancelEditing}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={saving || !titleDraft.trim()}
                class="h-8 cursor-pointer rounded-lg px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
                onclick={savePullRequest}
              >
                {saving ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </div>
        {:else if detailLoading}
          <div class="mt-8 flex flex-col gap-2.5">
            <Skeleton class="h-3 w-full rounded bg-muted" />
            <Skeleton class="h-3 w-11/12 rounded bg-muted" />
            <Skeleton class="h-3 w-3/4 rounded bg-muted" />
          </div>
        {:else if failedLoads.has("details") && !detail}
          <p class="mt-8 flex items-center gap-2 text-muted-foreground" role="alert">
            <span>Couldn’t load the description.</span>
            <button
              type="button"
              class="cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              onclick={refresh}
            >
              Retry
            </button>
          </p>
        {:else if detail?.body?.trim()}
          <section
            class="prose mt-8 max-w-[104ch]"
            aria-label="Pull request description"
          >
            <GithubMarkdown
              source={detail.body}
              lineBreaks
            />
          </section>
        {/if}
        {#if !editing}
          <div class="mt-2">
            <PrReactionBar targetId={null} reactions={detail?.reactions} />
          </div>
        {/if}

        {#if railFolded}
          <div class="mt-8">
            {@render railPanel("inline")}
          </div>
        {/if}

        <div class="{railFolded ? 'mt-6' : 'mt-10'} mb-4 flex items-center gap-2">
          <h2
            class="text-xs font-medium st text-muted-foreground uppercase"
          >
            Activity
          </h2>
          <span class="flex-1"></span>
          {#if timeline.length > 3 || unresolvedCount > 0 || unresolvedOnly}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                {#snippet child({ props })}
                  <button
                    {...props}
                    type="button"
                    class="{FILTER_CHIP} {unresolvedOnly || filter !== 'all'
                      ? FILTER_CHIP_ON
                      : `${FILTER_CHIP_OFF} hover:bg-[var(--wash-2)] hover:text-foreground`}"
                    aria-label="Filter activity: {filterLabel}"
                  >
                    <span>{filterLabel}</span>
                    <CaretDownIcon size={12} class="shrink-0 opacity-70" aria-hidden="true" />
                  </button>
                {/snippet}
              </DropdownMenu.Trigger>
              <DropdownMenu.Content side="bottom" align="end" sideOffset={6} class="w-44">
                <DropdownMenu.RadioGroup
                  value={unresolvedOnly ? "unresolved" : filter}
                  onValueChange={selectFilter}
                >
                  {#each filterChips as chip (chip.value)}
                    <DropdownMenu.RadioItem value={chip.value}>
                      {chip.label}
                    </DropdownMenu.RadioItem>
                  {/each}
                  {#if unresolvedCount > 0 || unresolvedOnly}
                    <DropdownMenu.RadioItem value="unresolved">
                      <span class="min-w-0 flex-1 truncate">Unresolved</span>
                      <span class="mr-1 tabular-nums text-muted-foreground">{unresolvedCount}</span>
                    </DropdownMenu.RadioItem>
                  {/if}
                </DropdownMenu.RadioGroup>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          {/if}
        </div>

        <ActivityTimeline
          events={visibleTimeline}
          {diffPatch}
          loading={timelineLoading}
          loadFailed={timelineLoadFailed}
          onRetry={refresh}
          filtered={timelineFiltered}
          {authorName}
          {openedAt}
          {viewerLogin}
          {deletingCommentIds}
          {artifactsEnabled}
          onJump={jumpToFile}
          {onOpenCommit}
          onReply={replyToThread}
          onReplyToComment={replyToComment}
          onResolve={resolveThread}
          onDeleteComment={deleteComment}
        />
      </main>

      {#if !railFolded}
        {@render railPanel("column")}
      {/if}
    </div>
</div>



<FloatingComposer
  bind:this={commentOrb}
  bind:expanded={commentOpen}
  label="Comment on this pull request"
  hasUnsent={commentUnsent}
  testId="pr-comment-composer"
  onExpand={onCommentComposerOpen}
  glyph={showCommentOrb}
  class="right-[calc(0.75rem+2.5rem+0.5rem)] pointer-coarse:right-[calc(0.75rem+3rem+0.5rem)]"
  panelClass={showCommentOrb
    ? "right-[calc(0.75rem+2.5rem+0.5rem)] w-[min(44rem,calc(100%-1.5rem-3rem))] pointer-coarse:right-[calc(0.75rem+3rem+0.5rem)] pointer-coarse:w-[min(44rem,calc(100%-1.5rem-3.5rem))]"
    : "right-auto left-1/2 -translate-x-1/2 origin-bottom"}
  onOpened={() => commentBar?.focus()}
>
  {#snippet icon()}
    <CommentIcon size={18} strokeWidth={1.5} />
  {/snippet}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="rounded-2xl bg-background"
    onkeydown={(event) => {
      if (event.key !== "Escape" || !replyTarget || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      cancelReply();
    }}
  >
  {#if replyTarget}
    <div class="flex items-center gap-1.5 pt-2.5 text-xs text-muted-foreground">
      <ReplyIcon size={12} class="shrink-0" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate">
        Replying to <span class="font-medium text-foreground">{replyTarget.author}</span>
        {#if replyPreviewText(replyTarget)}
          <span aria-hidden="true">·</span> {replyPreviewText(replyTarget)}
        {/if}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="Cancel reply"
        title="Cancel reply · Esc"
        class="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground"
        onclick={cancelReply}
      >
        <CloseIcon size={12} aria-hidden="true" />
      </Button>
    </div>
  {/if}
  <CommentPostingBar
    bind:this={commentBar}
    class="static bottom-auto p-0 [background:none]"
    value={composer}
    onValueChange={(markdown) => (composer = markdown)}
    onSubmit={postComment}
    disabled={posting}
    placeholder={replyTarget ? `Reply to ${replyTarget.author}…` : "Write a comment…"}
    submitLabel={replyTarget ? "Reply" : "Comment"}
    submitAriaLabel={replyTarget ? "Post reply" : "Post comment"}
  >
    {#snippet leading()}
      <PrAvatar
        name={viewerLogin || "?"}
        url={viewerAvatarUrl}
        size="size-[25px] text-xs"
      />
    {/snippet}
    {#snippet submitContent()}
      <ArrowUpIcon size={13} weight="bold" />
    {/snippet}
  </CommentPostingBar>
  </div>
</FloatingComposer>
</div>

{#snippet leadingFacts()}
  {#if railFolded}
    <PrReviewerFacts
      {reviewers}
      loading={reviewersLoading}
      loadFailed={failedLoads.has("reviewers")}
      candidates={reviewerCandidates}
      candidatesLoading={reviewerCandidatesLoading}
      candidatesLoadFailed={failedLoads.has("reviewer-candidates")}
      mutation={reviewerMutation}
      onOpenMenu={openReviewerMenu}
      onRequest={canRequestReviewers ? requestReviewer : undefined}
      onRemove={canRequestReviewers ? removeReviewer : undefined}
      onRetry={refresh}
    />
  {/if}
  <dt class="flex items-center gap-2">
    <TagIcon size={12} class="shrink-0 opacity-80" aria-hidden="true" />
    Labels
  </dt>
  <dd class="flex min-h-6 min-w-0 items-center">
    <LabelPicker
      labels={detail?.labels ?? []}
      candidates={labelCandidates}
      loading={labelCandidatesLoading}
      loadFailed={failedLoads.has("label-candidates")}
      menuLabel="Edit pull request labels"
      onOpen={canManageLabels ? openLabelMenu : undefined}
      onSet={canManageLabels ? setLabels : undefined}
    />
  </dd>
{/snippet}

{#snippet railPanel(variant: "column" | "inline")}
  <PrActivityRail
    {variant}
    {detail}
    {readiness}
    pullRequest={pullRequest(pr.number)}
    {reviewers}
    {reviewersLoading}
    reviewersLoadFailed={failedLoads.has("reviewers")}
    {reviewerCandidates}
    {reviewerCandidatesLoading}
    reviewerCandidatesLoadFailed={failedLoads.has("reviewer-candidates")}
    {reviewerMutation}
    onOpenReviewerMenu={openReviewerMenu}
    onRequestReviewer={canRequestReviewers ? requestReviewer : undefined}
    onRemoveReviewer={canRequestReviewers ? removeReviewer : undefined}
    {changedFiles}
    {filesLoading}
    filesLoadFailed={failedLoads.has("changed-files")}
    {checks}
    {fixingCheckId}
    onFixCheck={onFixChecks ? fixCheck : undefined}
    onFileJump={(path) => jumpToFile(path)}
    onRetry={refresh}
    actions={prActions}
    {menu}
  />
{/snippet}

{#snippet prActions(readiness: MergeReadiness)}
  <PrActions
    {readiness}
    showPrimaryAction={showRailPrimaryAction}
    onAgentAction={runAgentAction}
    {detail}
    {feedbackCount}
    {addressCommentsReady}
    {addressingComments}
    onAddressComments={onAddressComments ? addressComments : undefined}
    pullRequest={pullRequest(pr.number)}
  />
{/snippet}

