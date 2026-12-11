<script lang="ts">
  import type { Snippet } from "svelte";
  import { MessageSquareText as CommentIcon } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { PAGE_PILL_GROUP } from "../../lib/page-chrome";
  import type { PullRequest } from "../../contexts/prs/pull-request.svelte";
  import PrPrimaryAction from "./PrPrimaryAction.svelte";
  import type { MergeAction, MergeReadiness } from "./lib/merge-readiness";

  let {
    number,
    pullRequest,
    readiness,
    onAgentAction,
    composerOpen,
    commentUnsent,
    onComment,
    agentReview,
  }: {
    number: number;
    pullRequest: PullRequest | null;
    readiness: MergeReadiness | null;
    onAgentAction: (move: MergeAction) => Promise<void>;
    composerOpen: boolean;
    commentUnsent: boolean;
    onComment: () => void;
    agentReview?: Snippet;
  } = $props();
</script>

<div
  class="@container/capsule pointer-events-none absolute inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom,0px))] z-20 flex justify-center px-3 {composerOpen
    ? 'invisible'
    : ''}"
  inert={composerOpen}
  data-testid="pr-action-capsule"
>
  <div class="{PAGE_PILL_GROUP} min-w-0 max-w-full" role="toolbar" aria-label="Pull request actions">
    <Button
      type="button"
      variant="ghost"
      class="relative h-[34px] shrink-0 cursor-pointer gap-1.5 rounded-full px-3 text-workspace-chrome font-normal text-foreground hover:bg-[var(--wash-1)] pointer-coarse:h-[42px] pointer-coarse:px-3.5"
      aria-label={commentUnsent ? "Comment, unsent draft" : "Comment"}
      data-testid="open-pr-comment-composer"
      onclick={onComment}
    >
      <CommentIcon class="size-4 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
      Comment
      {#if commentUnsent}
        <span class="size-1.5 shrink-0 rounded-full bg-(--solus-accent)" aria-hidden="true"></span>
      {/if}
    </Button>

    {#if readiness}
      <PrPrimaryAction {number} {pullRequest} {readiness} {onAgentAction} layout="capsule" />
    {/if}

    {#if agentReview}{@render agentReview()}{/if}
  </div>
</div>
