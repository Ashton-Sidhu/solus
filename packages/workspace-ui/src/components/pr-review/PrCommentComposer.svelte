<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import {
    ArrowUp as ArrowUpIcon,
    MessageSquareText as CommentIcon,
    Reply as ReplyIcon,
    X as CloseIcon,
  } from "@lucide/svelte";
  import type { PrCommentActivityItem } from "@solus/contracts/providers";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import PrAvatar from "../prs/PrAvatar.svelte";
  import { Button } from "../ui/button";
  import { CommentPostingBar } from "../ui/comment-posting-bar";
  import FloatingComposer from "../ui/floating-composer/FloatingComposer.svelte";
  import {
    commentReplyTarget,
    quotedReplyBody,
    replyPreviewText,
    type CommentReplyTarget,
  } from "./lib/comment-reply";
  import { prCommentDrafts } from "./lib/pr-comment-drafts";

  let {
    commentDraftKey,
    commentOpen = $bindable(false),
    showCommentOrb,
    onCommentComposerOpen,
    viewerLogin,
    viewerAvatarUrl,
    createComment,
    refreshComments,
  }: {
    commentDraftKey: string | null;
    commentOpen?: boolean;
    showCommentOrb: boolean;
    onCommentComposerOpen?: () => void;
    viewerLogin: string;
    viewerAvatarUrl: string;
    createComment: (body: string) => Promise<void>;
    refreshComments: () => Promise<void>;
  } = $props();

  let replyBody = $state("");
  let posting = $state(false);
  let commentBar = $state<ReturnType<typeof CommentPostingBar> | null>(null);
  let commentOrb = $state<ReturnType<typeof FloatingComposer> | null>(null);
  let replyTarget = $state<CommentReplyTarget | null>(null);
  const commentBody = $derived(commentDraftKey ? prCommentDrafts.get(commentDraftKey) : "");
  const composer = $derived(replyTarget ? replyBody : commentBody);
  const commentUnsent = $derived(commentBody.trim().length > 0 || replyTarget !== null);
  let destroyed = false;
  onDestroy(() => (destroyed = true));

  export async function replyToComment(comment: PrCommentActivityItem) {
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

  function editComment(markdown: string) {
    if (replyTarget) replyBody = markdown;
    else if (commentDraftKey) void prCommentDrafts.edit(commentDraftKey, markdown);
  }

  async function postComment(body: string): Promise<boolean> {
    const key = commentDraftKey;
    if (posting || !key) return false;
    const reply = replyTarget;
    const submittedText = composer;
    posting = true;
    let commentCreated = false;
    try {
      await createComment(reply ? quotedReplyBody(reply, body) : body);
      commentCreated = true;
      const cleared = reply ? replyTarget === reply && replyBody === submittedText
        : await prCommentDrafts.clearSubmitted(key, submittedText);
      if (destroyed || commentDraftKey !== key) return true;
      if (cleared && replyTarget === reply) {
        if (reply) {
          replyBody = "";
          replyTarget = null;
        }
        if (reply || !commentBody) void commentOrb?.fold();
      }
      await refreshComments();
    } catch (err) {
      toasts.error(
        commentCreated
          ? `Comment posted, but activity couldn't refresh: ${err instanceof Error ? err.message : String(err)}`
          : `Couldn't post comment: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      posting = false;
      if (!destroyed && commentDraftKey === key) requestInputFocus();
    }
    return commentCreated;
  }
</script>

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
      onValueChange={editComment}
      onSubmit={postComment}
      clearValueOnSubmit={false}
      disabled={posting || !commentDraftKey}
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
