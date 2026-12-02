<script lang="ts">
  import { MessageSquareText as CommentIcon, Sparkles as AgentIcon } from "@lucide/svelte";
  import * as Tooltip from "../ui/tooltip";
  import { Button } from "../ui/button";
  import { PAGE_PILL_GROUP } from "../../lib/page-chrome";
  import type { PullRequest } from "../../contexts/prs/pull-request.svelte";
  import PrPrimaryAction from "./PrPrimaryAction.svelte";
  import type { MergeAction, MergeReadiness } from "./lib/merge-readiness";

  /**
   * The pull request's three ways to act, in one capsule at the foot of the
   * page: write to the host, move the pull request, start an agent on it.
   *
   * It is the same at every pane width, so Merge and Comment are always where
   * the reader left them; only the move's label shortens on a narrow pane. It
   * takes the header pills' surface, so it sits on the page, and a move the
   * reader can make is the one tint in it. A composer opens in the capsule's
   * place, and the capsule comes back when the composer folds.
   */
  let {
    number,
    pullRequest,
    readiness,
    onAgentAction,
    composerOpen,
    commentUnsent,
    agentUnsent,
    onComment,
    onAgent,
  }: {
    number: number;
    pullRequest: PullRequest | null;
    /** Null until the host has described the pull request: no move yet. */
    readiness: MergeReadiness | null;
    onAgentAction: (move: MergeAction) => Promise<void>;
    /** A composer is open over the capsule's place. */
    composerOpen: boolean;
    commentUnsent: boolean;
    agentUnsent: boolean;
    onComment: () => void;
    /** Absent until the pull request has a checkout to start an agent in. */
    onAgent?: () => void;
  } = $props();
</script>

<!-- The full-width strip is the size container the move's label reads, so
     the label follows the pane, not the window. It lets clicks through to the
     page beside the capsule. -->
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

    {#if onAgent}
      <Tooltip.Root>
        <Tooltip.Trigger onclick={onAgent}>
          {#snippet child({ props })}
            <Button
              {...props}
              type="button"
              variant="ghost"
              class="relative size-[34px] shrink-0 cursor-pointer rounded-full p-0 text-(--solus-accent) hover:bg-[var(--wash-1)] hover:text-(--solus-accent) pointer-coarse:size-[42px]"
              aria-label={agentUnsent ? "Work with this pull request, unsent draft" : "Work with this pull request"}
              data-testid="open-page-composer"
            >
              <AgentIcon class="size-4" strokeWidth={1.5} aria-hidden="true" />
              {#if agentUnsent}
                <span class="absolute top-1 right-1 size-1.5 rounded-full bg-(--solus-accent)" aria-hidden="true"></span>
              {/if}
            </Button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content side="top" value="Work with this pull request" />
      </Tooltip.Root>
    {/if}
  </div>
</div>
