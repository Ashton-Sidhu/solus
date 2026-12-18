<script lang="ts">
  import { TimelineStep } from "../ui/timeline";
  import {
    ChevronDown as CaretDownIcon,
    CircleAlert as CircleAlertIcon,
    CircleCheck as CheckCircleIcon,
    CircleDashed as CircleDashedIcon,
    Ellipsis as EllipsisIcon,
    MessageCircle as MessageCircleIcon,
    GitCommitHorizontal as GitCommitIcon,
    LayoutTemplate as ArtifactIcon,
    LoaderCircle as LoaderIcon,
    Reply as ReplyIcon,
    Tag as TagIcon,
    Trash2 as TrashIcon,
  } from "@lucide/svelte";
  import { GitPullRequestIcon } from "../ui/octicons";
  import CommentMarkdown from '../github-markdown/CommentMarkdown.svelte';
  import { isOwnConversationComment } from "@solus/client-core/pull-request-comments";
  import type {
    PrCommentActivityItem,
    PrCommit,
    ReviewComment,
    ReviewThread,
  } from "@solus/contracts/providers";
  import {
    formatTimeAgoFromTimestamp,
    formatAbsoluteTimestamp,
  } from "../../lib/sessionUtils";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import { Skeleton } from "../ui/skeleton";
  import PrAvatar from "../prs/PrAvatar.svelte";
  import ArtifactActivityCard from "../artifact/ArtifactActivityCard.svelte";
  import PrReviewStateBadge from "../prs/PrReviewStateBadge.svelte";
  import PrThreadCard from "./PrThreadCard.svelte";
  import PrReactionBar from "../prs/PrReactionBar.svelte";
  import PrReactionPicker from "../prs/PrReactionPicker.svelte";
  import {
    activityEventKey,
    commitRunAuthorLabel,
    commitRunPreview,
    hasVisibleBody,
    prLabelActivityText,
    reviewActivityText,
    reviewThreadDiffHunks,
    threadStartsFolded,
    type ActivityEvent,
  } from "./lib/activity-data";
  import { TIMELINE_WINDOW_PAGE, windowTimeline } from "../../lib/timeline-window";

  let {
    events,
    diffPatch = null,
    loading = false,
    loadFailed = false,
    onRetry,
    filtered = false,
    authorName,
    openedAt,
    viewerLogin,
    deletingCommentIds,
    artifactsEnabled = true,
    onJump,
    onOpenCommit,
    onReply,
    onReplyToComment,
    onResolve,
    onDeleteComment,
  }: {
    events: ActivityEvent[];
    diffPatch?: string | null;
    loading?: boolean;
    loadFailed?: boolean;
    onRetry?: () => void;
    filtered?: boolean;
    authorName: string;
    openedAt: number | null;
    viewerLogin: string;
    deletingCommentIds: ReadonlySet<string>;
    artifactsEnabled?: boolean;
    onJump?: (path: string, line: number | null) => void;
    onOpenCommit?: (commit: PrCommit) => void;
    onReply: (threadId: string, body: string) => Promise<ReviewComment>;
    onReplyToComment?: (comment: PrCommentActivityItem) => void;
    onResolve: (threadId: string, resolved: boolean) => Promise<void>;
    onDeleteComment: (commentId: string) => Promise<void>;
  } = $props();

  const threadDiffHunks = $derived(reviewThreadDiffHunks(diffPatch, events));

  const expandedRuns = $state<Record<string, boolean>>({});

  function expandRun(key: string) {
    expandedRuns[key] = true;
    requestInputFocus();
  }

  const collapsedComments = $state<Record<string, boolean>>({});

  function toggleComment(key: string) {
    collapsedComments[key] = !collapsedComments[key];
  }

  const unfoldedThreads = $state<Record<string, boolean>>({});

  let revealedCount = $state(0);
  const timelineWindow = $derived(windowTimeline(events, revealedCount));

  let openArtifactWorkId = $state<string | null>(null);

  function toggleArtifact(workId: string) {
    openArtifactWorkId = openArtifactWorkId === workId ? null : workId;
  }

  function commentTs(createdAt: string): number {
    return new Date(createdAt).getTime();
  }
</script>

{#snippet collapseToggle(key: string, author: string)}
  {@const collapsed = collapsedComments[key] ?? false}
  <Button
    type="button"
    variant="ghost"
    size="icon-xs"
    aria-expanded={!collapsed}
    aria-label="{collapsed ? 'Expand' : 'Collapse'} comment from {author}"
    class="text-sm shrink-0 cursor-pointer text-muted-foreground opacity-0 transition-[opacity,color] hover:text-foreground focus-visible:opacity-100 group-hover/comment:opacity-100 pointer-coarse:opacity-100 {collapsed
      ? 'opacity-100'
      : ''}"
    onclick={() => toggleComment(key)}
  >
    <CaretDownIcon
      size={12}
      weight="bold"
      class="transition-transform duration-150 {collapsed ? '-rotate-90' : ''}"
    />
  </Button>
{/snippet}

{#snippet replyButton(comment: PrCommentActivityItem)}
  <Button
    type="button"
    variant="ghost"
    size="icon-xs"
    aria-label="Reply to {comment.author}"
    title="Reply"
    class="shrink-0 cursor-pointer text-muted-foreground opacity-0 transition-[opacity,color] hover:text-foreground focus-visible:opacity-100 group-hover/comment:opacity-100 pointer-coarse:opacity-100"
    onclick={() => onReplyToComment?.(comment)}
  >
    <ReplyIcon size={12} aria-hidden="true" />
  </Button>
{/snippet}

{#snippet deleteCommentButton(commentId: string, author: string)}
  <Button
    type="button"
    variant="ghost"
    size="icon-xs"
    disabled={deletingCommentIds.has(commentId)}
    aria-label="Delete comment from {author}"
    title="Delete comment"
    class="shrink-0 cursor-pointer text-muted-foreground opacity-0 transition-[opacity,color] hover:text-destructive focus-visible:opacity-100 group-hover/comment:opacity-100 pointer-coarse:opacity-100"
    onclick={() => void onDeleteComment(commentId)}
  >
    {#if deletingCommentIds.has(commentId)}
      <LoaderIcon size={12} class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
    {:else}
      <TrashIcon size={12} aria-hidden="true" />
    {/if}
  </Button>
{/snippet}

{#snippet eventRow(event: ActivityEvent)}
  {#if event.kind === "commits"}
    {@const preview = commitRunPreview(
      event.commits,
      expandedRuns[activityEventKey(event)] ?? false,
    )}
    <TimelineStep layout="activity" class="[contain-intrinsic-size:auto_8rem] [content-visibility:auto]">
      {#snippet glyph()}
        <GitCommitIcon size={12} weight="bold" />
      {/snippet}
      <div class="min-w-0 flex-1 pt-1">
        <p class="text-muted-foreground">
          <span class="font-medium text-foreground"
            >{commitRunAuthorLabel(event.commits, authorName)}</span
          >
          added {event.commits.length}
          {event.commits.length === 1 ? "commit" : "commits"}
          <TooltipUI.Root>
            <TooltipUI.Trigger>
              {#snippet child({ props: tooltipProps })}
                <span {...tooltipProps}
            >· {formatTimeAgoFromTimestamp(event.ts)}</span
          >
              {/snippet}
            </TooltipUI.Trigger>
            <TooltipUI.Content value={formatAbsoluteTimestamp(event.ts)} />
          </TooltipUI.Root>
        </p>
        <ul class="mt-1 flex flex-col" role="list">
          {#each preview.visible as commit (commit.sha)}
            <li>
              <button
                type="button"
                class="group/commit -mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-center gap-2.5 overflow-hidden rounded-md px-2 py-1 text-left transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                aria-label="View changes in commit {commit.sha.slice(0, 7)}"
                onclick={() => onOpenCommit?.(commit)}
              >
                <code class="shrink-0 font-mono text-[0.9em] text-primary"
                  >{commit.sha.slice(0, 7)}</code
                >
                <span
                  class="min-w-0 flex-1 truncate text-foreground/80 transition-colors group-hover/commit:text-foreground"
                  >{commit.message}</span
                >
              </button>
            </li>
          {/each}
        </ul>
        {#if preview.hidden > 0}
          <Button
            type="button"
            variant="ghost"
            class="-mx-2 mt-1.5 h-[24px] cursor-pointer justify-start rounded-md border-0 bg-transparent px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            onclick={() => expandRun(activityEventKey(event))}
          >
            Show {preview.hidden} more commit{preview.hidden === 1 ? "" : "s"}
          </Button>
        {/if}
      </div>
    </TimelineStep>
  {:else if event.kind === "label"}
    <TimelineStep layout="activity">
      {#snippet glyph()}
        <TagIcon size={12} />
      {/snippet}
      <p class="min-w-0 flex-1 pt-1 text-muted-foreground">
        {prLabelActivityText(event.item, viewerLogin)}
        <TooltipUI.Root>
          <TooltipUI.Trigger>
            {#snippet child({ props: tooltipProps })}
              <span {...tooltipProps}>· {formatTimeAgoFromTimestamp(event.ts)}</span>
            {/snippet}
          </TooltipUI.Trigger>
          <TooltipUI.Content value={formatAbsoluteTimestamp(event.ts)} />
        </TooltipUI.Root>
      </p>
    </TimelineStep>
  {:else if event.kind === "artifact"}
    <TimelineStep layout="activity" tone="accent">
      {#snippet glyph()}
        <ArtifactIcon size={12} />
      {/snippet}
      <div class="min-w-0 flex-1 pt-0.5">
        <p class="text-muted-foreground">
          An artifact was linked
          <TooltipUI.Root>
            <TooltipUI.Trigger>
              {#snippet child({ props: tooltipProps })}
                <span {...tooltipProps}>· {formatTimeAgoFromTimestamp(event.ts)}</span>
              {/snippet}
            </TooltipUI.Trigger>
            <TooltipUI.Content value={formatAbsoluteTimestamp(event.ts)} />
          </TooltipUI.Root>
        </p>
        <div class="mt-2">
          <ArtifactActivityCard
            workId={event.artifact.workId}
            title={event.artifact.title}
            via={event.artifact.taskTitle}
            open={openArtifactWorkId === event.artifact.workId}
            enabled={artifactsEnabled}
            onToggle={() => toggleArtifact(event.artifact.workId)}
          />
        </div>
      </div>
    </TimelineStep>
  {:else if event.kind === "thread"}
    <TimelineStep layout="activity" tone={event.thread.isResolved ? "positive" : undefined} class="[contain-intrinsic-size:auto_8rem] [content-visibility:auto]">
      {#snippet glyph()}
        {#if event.thread.isResolved}
          <CheckCircleIcon size={13} weight="fill" />
        {:else if event.thread.isOutdated}
          <CircleDashedIcon size={13} />
        {:else}
          <MessageCircleIcon size={13} />
        {/if}
      {/snippet}
      <div class="min-w-0 flex-1">
        <PrThreadCard
          thread={event.thread}
          fullDiffHunk={threadDiffHunks.get(event.thread.id)}
          bind:unfolded={
            () => unfoldedThreads[event.thread.id] ?? false,
            (shown) => (unfoldedThreads[event.thread.id] = shown)
          }
          {onJump}
          {onReply}
          {onResolve}
        />
      </div>
    </TimelineStep>
  {:else}
    {@const ts = commentTs(event.comment.createdAt)}
    {@const eventKey = activityEventKey(event)}
    {@const hasBody = hasVisibleBody(event.comment.body)}
    {@const hasContent = hasBody || event.threads.length > 0}
    {@const contentOpen = hasContent && !collapsedComments[eventKey]}
    <TimelineStep layout="activity" tone="avatar" class="[contain-intrinsic-size:auto_8rem] [content-visibility:auto]">
      {#snippet glyph()}
        <PrAvatar
          name={event.comment.author}
          url={event.comment.authorAvatarUrl}
          size="size-[22px] text-[10px]"
        />
      {/snippet}
      <article class="group/comment min-w-0 flex-1">
        <div class="flex min-h-6 items-center gap-2">
          <h3 class="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1">
            <span class="truncate font-medium text-foreground">{event.comment.author}</span>
            {#if event.comment.kind === "review"}
              <span class="text-muted-foreground">{reviewActivityText(event.comment)}</span>
            {:else}
              <span class="sr-only">commented</span>
            {/if}
            <TooltipUI.Root>
              <TooltipUI.Trigger>
                {#snippet child({ props: tooltipProps })}
                  <span {...tooltipProps} class="text-muted-foreground">
                    {formatTimeAgoFromTimestamp(ts)}
                  </span>
                {/snippet}
              </TooltipUI.Trigger>
              <TooltipUI.Content value={formatAbsoluteTimestamp(ts)} />
            </TooltipUI.Root>
            {#if event.comment.kind === "review" && event.comment.reviewState && event.comment.reviewState !== "COMMENTED"}
              <span class="inline-flex">
                <PrReviewStateBadge state={event.comment.reviewState} />
              </span>
            {/if}
            {#if event.threads.length > 0}
              <span class="text-muted-foreground tabular-nums">
                {event.threads.length} {event.threads.length === 1 ? "thread" : "threads"}
              </span>
            {/if}
          </h3>
          <PrReactionPicker
            targetId={event.comment.id}
            reactions={event.comment.reactions}
            class="size-5 opacity-0 group-hover/comment:opacity-100 pointer-coarse:opacity-100"
          />
          {#if onReplyToComment && hasBody}
            {@render replyButton(event.comment)}
          {/if}
          {#if hasContent}
            {@render collapseToggle(eventKey, event.comment.author)}
          {/if}
          {#if isOwnConversationComment(event.comment, viewerLogin)}
            {@render deleteCommentButton(event.comment.id, event.comment.author)}
          {/if}
        </div>
        {#if contentOpen && hasBody}
          <div class="mt-1 [&_.prose]:[--prose-size:calc(0.8125rem*var(--solus-font-scale,1))]">
            <CommentMarkdown source={event.comment.body} lineBreaks />
          </div>
        {/if}
        {#if !collapsedComments[eventKey]}
          <PrReactionBar targetId={event.comment.id} reactions={event.comment.reactions} />
        {/if}
        {#if contentOpen && event.threads.length > 0}
          <div class="mt-3 flex flex-col gap-3">
            {#each event.threads as thread (thread.id)}
              <PrThreadCard
                {thread}
                headingTag="h4"
                fullDiffHunk={threadDiffHunks.get(thread.id)}
                bind:unfolded={
                  () => unfoldedThreads[thread.id] ?? false,
                  (shown) => (unfoldedThreads[thread.id] = shown)
                }
                {onJump}
                {onReply}
                {onResolve}
              />
            {/each}
          </div>
        {/if}
      </article>
    </TimelineStep>
  {/if}
{/snippet}
<ol
  class="relative flex flex-col gap-6"
  role="list"
>
  <span
    class="absolute top-2 bottom-2 left-[11px] w-px bg-border"
    aria-hidden="true"
  ></span>

  <TimelineStep layout="activity" tone="accent" class="[contain-intrinsic-size:auto_8rem] [content-visibility:auto]">
    {#snippet glyph()}
      <GitPullRequestIcon size={13} />
    {/snippet}
    <div class="min-w-0 flex-1 pt-1">
      <p class="text-muted-foreground">
        <span class="font-medium text-foreground">{authorName}</span>
        opened this pull request{#if openedAt}{" "}<TooltipUI.Root>
          <TooltipUI.Trigger>
            {#snippet child({ props: tooltipProps })}
              <span {...tooltipProps}
            class="text-muted-foreground"
          >
            · {formatTimeAgoFromTimestamp(openedAt)}</span
          >
            {/snippet}
          </TooltipUI.Trigger>
          <TooltipUI.Content value={formatAbsoluteTimestamp(openedAt)} />
        </TooltipUI.Root>{/if}
      </p>
    </div>
  </TimelineStep>

  {#if loadFailed}
    <TimelineStep layout="activity">
      {#snippet glyph()}
        <CircleAlertIcon size={13} />
      {/snippet}
      <p class="flex min-w-0 flex-1 items-center gap-2 pt-1 text-muted-foreground" role="alert">
        <span class="min-w-0">Couldn’t load the activity.</span>
        {#if onRetry}
          <button
            type="button"
            class="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
            onclick={onRetry}
          >
            Retry
          </button>
        {/if}
      </p>
    </TimelineStep>
  {:else if loading}
    {#each [0, 1, 2] as ghost (ghost)}
      <TimelineStep layout="activity" ariaHidden>
        {#snippet glyph()}
          <Skeleton class="size-full rounded-full bg-[color-mix(in_oklch,var(--foreground)_6%,var(--background))]" />
        {/snippet}
        <div class="flex min-w-0 flex-1 flex-col gap-2 pt-1.5">
          <Skeleton class="h-3 w-52 rounded bg-muted" />
          {#if ghost !== 2}
            <Skeleton class="h-3 w-80 max-w-full rounded bg-muted" />
          {/if}
        </div>
      </TimelineStep>
    {/each}
  {:else}
    {#each timelineWindow.before as event (activityEventKey(event))}
      {@render eventRow(event)}
    {/each}
    {#if timelineWindow.hiddenCount > 0}
      <TimelineStep layout="activity">
        {#snippet glyph()}
          <EllipsisIcon size={13} />
        {/snippet}
        <Button
          type="button"
          variant="ghost"
          class="-mx-2 h-[26px] cursor-pointer justify-start rounded-md border-0 bg-transparent px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          onclick={() => (revealedCount += TIMELINE_WINDOW_PAGE)}
        >
          Show {Math.min(timelineWindow.hiddenCount, TIMELINE_WINDOW_PAGE)} of {timelineWindow.hiddenCount} hidden
          {timelineWindow.hiddenCount === 1 ? "event" : "events"}
        </Button>
      </TimelineStep>
    {/if}
    {#each timelineWindow.after as event (activityEventKey(event))}
      {@render eventRow(event)}
    {/each}
    {#if filtered && events.length === 0}
      <TimelineStep layout="activity" class="[contain-intrinsic-size:auto_8rem] [content-visibility:auto]">
        <p class="min-w-0 flex-1 pt-1  text-muted-foreground">
          Nothing matches this filter.
        </p>
      </TimelineStep>
    {/if}
  {/if}
</ol>
