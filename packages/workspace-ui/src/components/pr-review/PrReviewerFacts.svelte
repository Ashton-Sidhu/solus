<script lang="ts">
  import {
    LoaderCircle as CircleNotchIcon,
    RotateCw as RotateIcon,
    UserRoundPlus as UserPlusIcon,
    Users as UsersIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import type { PrReviewer, PrReviewerCandidate } from "@solus/contracts/providers";
  import PrAvatar from "../prs/PrAvatar.svelte";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { Skeleton } from "../ui/skeleton";
  import * as TooltipUI from "../ui/tooltip";
  import ReviewerRequestMenu from "./ReviewerRequestMenu.svelte";
  import ReviewerVerdictIcon from "./ReviewerVerdictIcon.svelte";
  import { reviewerRingColor, reviewerRowAction, reviewerStateColor, reviewerStateLabel } from "./lib/reviewer-state";

  let {
    reviewers,
    loading,
    loadFailed = false,
    candidates = [],
    candidatesLoading = false,
    candidatesLoadFailed = false,
    mutation = null,
    onOpenMenu,
    onRequest,
    onRemove,
    onRetry,
  }: {
    reviewers: PrReviewer[];
    loading: boolean;
    loadFailed?: boolean;
    candidates?: PrReviewerCandidate[];
    candidatesLoading?: boolean;
    candidatesLoadFailed?: boolean;
    mutation?: string | null;
    onOpenMenu?: () => void;
    onRequest?: (login: string) => void;
    onRemove?: (reviewerId: string, kind?: 'user' | 'team') => void;
    onRetry?: () => void;
  } = $props();

  let menuOpen = $state(false);
  let addTrigger = $state<HTMLButtonElement | null>(null);

  function handleMenuOpenChange(open: boolean): void {
    menuOpen = open;
    if (open) onOpenMenu?.();
  }

  function reviewerAction(reviewer: PrReviewer) {
    const action = reviewerRowAction(reviewer.state);
    const run = action.kind === "remove" ? onRemove : onRequest;
    return run ? { ...action, run } : null;
  }
</script>

{#snippet verdictAvatar(reviewer: PrReviewer)}
  <span
    class="grid size-5 shrink-0 place-items-center rounded-full bg-background shadow-[inset_0_0_0_2px_var(--ring-color),0_0_0_1px_var(--background)]"
    style:--ring-color={reviewerRingColor(reviewer.state)}
  >
    <span class="grid {reviewer.state === null ? 'opacity-60' : ''}">
      <PrAvatar name={reviewer.login} url={reviewer.avatarUrl ?? ""} size="size-[13px] text-[7px]" />
    </span>
  </span>
{/snippet}

<dt class="flex items-center gap-2">
  <UsersIcon size={12} class="shrink-0 opacity-80" aria-hidden="true" />
  Reviewers
</dt>
<dd class="flex min-h-6 min-w-0 flex-wrap items-center gap-1">
  {#if loading}
    <Skeleton class="size-5 rounded-full bg-muted" />
  {:else if loadFailed}
    <span>Couldn’t load reviewers.</span>
    {#if onRetry}
      <button
        type="button"
        class="cursor-pointer rounded-md px-1.5 py-0.5 font-medium text-foreground transition-colors hover:bg-[var(--wash-2)]"
        onclick={onRetry}
      >
        Retry
      </button>
    {/if}
  {:else}
    <TooltipUI.Root>
      <TooltipUI.Trigger>
        {#snippet child({ props: tooltipProps })}
    <span {...tooltipProps} class="flex items-center -space-x-[5px]">
    {#each reviewers as reviewer (reviewer.login)}
      {@const action = reviewerAction(reviewer)}
      {@const busy = mutation === reviewer.login}
      {@const verdict = reviewerStateLabel(reviewer.state)}
      {#if action}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <button
                {...props}
                type="button"
                class="relative grid size-5 shrink-0 cursor-pointer place-items-center rounded-full focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)]"
                aria-label={`${reviewer.login}, ${verdict}`}
              >
                {#if busy}
                  <CircleNotchIcon
                    size={10}
                    class="animate-spin text-muted-foreground [animation-duration:0.9s]"
                  />
                {:else}
                  {@render verdictAvatar(reviewer)}
                {/if}
              </button>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content side="bottom" align="start" sideOffset={6} class="min-w-44">
            <DropdownMenu.Label class="flex items-center gap-2">
              <PrAvatar name={reviewer.login} url={reviewer.avatarUrl ?? ""} size="size-4 text-xs" />
              <span class="min-w-0 truncate">{reviewer.login}</span>
              <span class="shrink-0 text-muted-foreground">· {verdict}</span>
            </DropdownMenu.Label>
            <DropdownMenu.Separator />
            <DropdownMenu.Item disabled={busy} onSelect={() => action.run(reviewer.login)}>
              {#if action.kind === "remove"}
                <XIcon size={13} class="shrink-0 text-muted-foreground" />
                Remove review request
              {:else}
                <RotateIcon size={13} class="shrink-0 text-muted-foreground" />
                Request review again
              {/if}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {:else}
        <span
          class="relative grid size-5 shrink-0 place-items-center rounded-full"
          role="img"
          aria-label={`${reviewer.login}, ${verdict}`}
        >
          {@render verdictAvatar(reviewer)}
        </span>
      {/if}
    {/each}
    </span>
        {/snippet}
      </TooltipUI.Trigger>
      {#if reviewers.length > 0}
        <TooltipUI.Content side="bottom" class="flex-col items-stretch gap-1 px-2 py-1.5">
          {#each reviewers as reviewer (reviewer.login)}
            <span class="flex items-center gap-2">
              <PrAvatar name={reviewer.login} url={reviewer.avatarUrl ?? ""} size="size-4 text-[8px]" />
              <span class="min-w-0 truncate">{reviewer.login}</span>
              <span class="ml-auto inline-flex shrink-0 items-center gap-1 pl-3 font-normal" style:color={reviewerStateColor(reviewer.state)}>
                <ReviewerVerdictIcon state={reviewer.state} size={12} />
                {reviewerStateLabel(reviewer.state)}
              </span>
            </span>
          {/each}
        </TooltipUI.Content>
      {/if}
    </TooltipUI.Root>
    {#if onRequest}
      <button
        bind:this={addTrigger}
        type="button"
        class="grid size-5 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--wash-2)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] aria-expanded:bg-[var(--wash-2)] aria-expanded:text-foreground"
        aria-label="Request a reviewer"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="Request a reviewer"
        onclick={() => handleMenuOpenChange(!menuOpen)}
      >
        {#if candidatesLoading && menuOpen}
          <CircleNotchIcon size={11} class="animate-spin [animation-duration:0.9s]" />
        {:else}
          <UserPlusIcon size={12} />
        {/if}
      </button>
      <ReviewerRequestMenu
        bind:open={menuOpen}
        anchor={addTrigger}
        align="start"
        {reviewers}
        {candidates}
        loading={candidatesLoading}
        loadFailed={candidatesLoadFailed}
        {mutation}
        onOpenChange={handleMenuOpenChange}
        {onRequest}
        {onRemove}
      />
    {:else if reviewers.length === 0}
      <span>No one requested yet</span>
    {/if}
  {/if}
</dd>
