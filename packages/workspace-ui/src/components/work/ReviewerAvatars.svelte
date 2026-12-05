<script lang="ts">
  import { parseUserKey } from "@solus/contracts/user";
  import type { WorkReviewerSummary } from "@solus/contracts/work-review";
  import { AvatarBadge } from "../ui/avatar-badge";
  import * as TooltipUI from "../ui/tooltip";
  import UserAvatar from "../users/UserAvatar.svelte";
  import ReviewDecisionIcon from "./ReviewDecisionIcon.svelte";
  import { isVerdict, reviewerActivity } from "./lib/work-review";

  let { reviewers, size = 16, max = 3, nameOf = (reviewer) => reviewer.displayName, class: className = "" }: {
    reviewers: WorkReviewerSummary[];
    size?: 14 | 16;
    max?: number;
    nameOf?: (reviewer: WorkReviewerSummary) => string;
    class?: string;
  } = $props();
</script>

{#if reviewers.length > 0}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props })}
        <span {...props} class="inline-flex shrink-0 items-center gap-1.5 {className}" data-testid="reviewer-avatars">
          {#each reviewers.slice(0, max) as reviewer (reviewer.reviewerId)}
            {#snippet verdict()}
              <ReviewDecisionIcon decision={reviewer.decision} size={10} />
            {/snippet}
            <AvatarBadge badge={isVerdict(reviewer) ? verdict : undefined}>
              <UserAvatar user={{ id: parseUserKey(reviewer.reviewerId), displayName: nameOf(reviewer) }} {size} />
            </AvatarBadge>
          {/each}
          {#if reviewers.length > max}
            <span class="text-(--solus-text-tertiary) tabular-nums">+{reviewers.length - max}</span>
          {/if}
        </span>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content class="flex-col items-start gap-1 py-1">
      {#each reviewers as reviewer (reviewer.reviewerId)}
        <span class="flex items-center gap-1.5">
          <ReviewDecisionIcon decision={reviewer.decision} isStale={reviewer.isStale} size={12} />
          <span>{nameOf(reviewer)}</span>
          <span class="font-normal text-(--solus-text-secondary)">{reviewerActivity(reviewer)}</span>
        </span>
      {/each}
    </TooltipUI.Content>
  </TooltipUI.Root>
{/if}
