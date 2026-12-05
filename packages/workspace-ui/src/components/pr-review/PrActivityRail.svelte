<script lang="ts">
  import { localApi } from "@solus/client-core/local-api";
  import {
    CircleAlert as CircleAlertIcon,
    CircleCheck as CheckCircleIcon,
    CircleDashed as CircleDashedIcon,
    ChevronRight as CaretRightIcon,
    CircleX as XCircleIcon,
    Clock as ClockIcon,
    GitMerge as GitMergeIcon,
    Hammer as HammerIcon,
    LoaderCircle as CircleNotchIcon,
    Pen as PencilSimpleIcon,
    RotateCw as RotateIcon,
    ShieldAlert as ShieldAlertIcon,
    UserRoundPlus as UserPlusIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import FileIcon from "../ui/file-icon/FileIcon.svelte";
  import { CheckCircleFillIcon, DotFillIcon, XCircleFillIcon } from "../ui/octicons";
  import { untrack, type Snippet } from "svelte";
  import type { ChangedFileStat } from "@solus/contracts/types";
  import type { CheckItem, PrChecksSummary } from "@solus/contracts/checks-types";
  import type {
    PullRequest,
    PrReviewer,
    PrReviewerCandidate,
  } from "@solus/contracts/providers";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import VirtualList from "../ui/list-page/VirtualList.svelte";
  import PrAvatar from "../prs/PrAvatar.svelte";
  import { AvatarBadge } from "../ui/avatar-badge";
  import { checkDuration, orderedChecks } from "../prs/lib/checks";
  import { checkVerdict, checksSummary } from "./lib/check-verdict";
  import {
    reviewerRowAction,
    reviewerStateLabel,
  } from "./lib/reviewer-state";
  import { fileName, dirName } from "./lib/activity-data";
  import {
    readinessTone,
    waitingWorkflowRuns,
    type MergeReadiness,
  } from "./lib/merge-readiness";
  import {
    CHECKS_VISIBLE_ROWS,
    FILES_VISIBLE_ROWS,
    fileRowHeight,
    listViewportHeight,
  } from "./lib/rail-rows";
  import { Skeleton } from "../ui/skeleton";
  import ReviewerRequestMenu from "./ReviewerRequestMenu.svelte";
  import ReviewerVerdictIcon from "./ReviewerVerdictIcon.svelte";
  import type { PullRequest as IndexedPullRequest } from "../../contexts/prs/pull-request.svelte";

  let {
    detail,
    readiness,
    pullRequest = null,
    reviewers,
    reviewersLoading,
    reviewersLoadFailed = false,
    reviewerCandidates = [],
    reviewerCandidatesLoading = false,
    reviewerCandidatesLoadFailed = false,
    reviewerMutation = null,
    onOpenReviewerMenu,
    onRequestReviewer,
    onRemoveReviewer,
    changedFiles,
    filesLoading,
    filesLoadFailed = false,
    checks,
    fixingCheckId = null,
    onFixCheck,
    onFileJump,
    onRetry,
    actions,
    menu,
    variant = "column",
  }: {
    detail: PullRequest | null;
    readiness: MergeReadiness | null;
    pullRequest?: IndexedPullRequest | null;
    reviewers: PrReviewer[];
    reviewersLoading: boolean;
    reviewersLoadFailed?: boolean;
    reviewerCandidates?: PrReviewerCandidate[];
    reviewerCandidatesLoading?: boolean;
    reviewerCandidatesLoadFailed?: boolean;
    reviewerMutation?: string | null;
    onOpenReviewerMenu?: () => void;
    onRequestReviewer?: (login: string) => void;
    onRemoveReviewer?: (reviewerId: string, kind?: 'user' | 'team') => void;
    changedFiles: ChangedFileStat[];
    filesLoading: boolean;
    filesLoadFailed?: boolean;
    checks?: PrChecksSummary;
    fixingCheckId?: string | null;
    onFixCheck?: (check: CheckItem) => void;
    onFileJump?: (path: string) => void;
    onRetry?: () => void;
    actions?: Snippet<[MergeReadiness]>;
    menu?: Snippet;
    variant?: "column" | "inline";
  } = $props();

  const inline = $derived(variant === "inline");
  const tone = $derived(readiness ? readinessTone(readiness.key) : "neutral");

  let reviewerMenuOpen = $state(false);
  let reviewerTrigger = $state<HTMLButtonElement | null>(null);
  const startsOpen = untrack(() => variant === "column");
  let sectionOpen = $state({
    reviewers: startsOpen,
    checks: false,
    files: startsOpen,
  });
  type SectionKey = keyof typeof sectionOpen;

  const allChecks = $derived(orderedChecks(checks));
  const waitingRuns = $derived(
    (detail && waitingWorkflowRuns(detail, pullRequest?.pendingWorkflowRuns)?.runs) || [],
  );
  const checksHeadline = $derived(checksSummary(allChecks, waitingRuns.length));
  const needsAttention = $derived(
    checksHeadline.icon === "failed" || checksHeadline.icon === "waiting",
  );
  const hasChecksSection = $derived(allChecks.length > 0 || waitingRuns.length > 0);
  $effect(() => {
    if (needsAttention) sectionOpen.checks = true;
  });
  let showAllChecks = $state(false);
  const visibleChecks = $derived(
    showAllChecks ? allChecks : allChecks.slice(0, CHECKS_VISIBLE_ROWS),
  );
  const hiddenCheckCount = $derived(allChecks.length - visibleChecks.length);
  const checksGap = $derived(
    inline ? "" : !sectionOpen.reviewers ? "" : "mt-6",
  );
  const filesGap = $derived(
    hasChecksSection ? (sectionOpen.checks ? "mt-6" : "") : checksGap,
  );
  const approvedReviewers = $derived(
    reviewers.reduce(
      (count, reviewer) => count + (reviewer.state === "APPROVED" ? 1 : 0),
      0,
    ),
  );
  const reviewersEmpty = $derived(
    !reviewersLoading && !reviewersLoadFailed && reviewers.length === 0,
  );
  function handleReviewerMenuOpenChange(open: boolean): void {
    reviewerMenuOpen = open;
    if (open) onOpenReviewerMenu?.();
  }

  function reviewerAction(reviewer: PrReviewer) {
    const action = reviewerRowAction(reviewer.state);
    const run = action.kind === "remove" ? onRemoveReviewer : onRequestReviewer;
    return run ? { ...action, run } : null;
  }

  const fileRowSizes = $derived(
    changedFiles.map(fileRowHeight),
  );
  const fileRowSize = $derived((index: number) => fileRowSizes[index] ?? 0);
  const filesViewportHeight = $derived(
    listViewportHeight(fileRowSizes, FILES_VISIBLE_ROWS),
  );

  function openCheck(item: CheckItem) {
    if (!item.detailsUrl) return;
    void localApi.openExternal(item.detailsUrl);
    requestInputFocus();
  }

  function openWorkflowRun(url: string | null) {
    if (!url) return;
    void localApi.openExternal(url);
    requestInputFocus();
  }
</script>

{#snippet sectionHead(label: string, key: SectionKey, trailing?: Snippet, foldable = true)}
  {#if foldable}
    <h3>
      <button
        type="button"
        aria-expanded={sectionOpen[key]}
        class="group/head -mx-2 flex min-h-9 {sectionOpen[key] ? 'mb-1' : ''} w-[calc(100%+1rem)] cursor-pointer items-center gap-1.5 rounded-lg px-2 text-left transition-colors duration-(--duration-quick) ease-(--ease-premium) hover:bg-[var(--wash-2)] focus-visible:bg-[var(--wash-2)] focus-visible:outline-none"
        onclick={() => (sectionOpen[key] = !sectionOpen[key])}
      >
        <span class="shrink-0 font-medium text-foreground">{label}</span>
        <CaretRightIcon
          size={12}
          class="shrink-0 text-muted-foreground opacity-50 transition-[transform,opacity] duration-200 ease-(--ease-premium) group-hover/head:opacity-90 motion-reduce:transition-none {sectionOpen[key]
            ? 'rotate-90'
            : ''}"
          aria-hidden="true"
        />
        <span class="ml-auto flex min-w-0 items-center justify-end text-xs">
          {#if trailing}{@render trailing()}{/if}
        </span>
      </button>
    </h3>
  {:else}
    <h3 class="flex min-h-9 items-center gap-1.5">
      <span class="shrink-0 font-medium text-foreground">{label}</span>
      <span class="ml-auto flex min-w-0 items-center justify-end text-xs">
        {#if trailing}{@render trailing()}{/if}
      </span>
    </h3>
  {/if}
{/snippet}

{#snippet loadFailure(message: string)}
  <p class="flex items-center gap-2 px-2 py-1 text-muted-foreground">
    <span class="min-w-0 flex-1">{message}</span>
    {#if onRetry}
      <button
        type="button"
        class="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-[var(--wash-2)]"
        onclick={onRetry}
      >
        Retry
      </button>
    {/if}
  </p>
{/snippet}

{#snippet readinessGlyph()}
  <span
    class="grid h-[1lh] shrink-0 place-items-center {tone === 'positive'
      ? 'text-(--solus-art-positive)'
      : tone === 'negative'
        ? 'text-(--solus-art-negative)'
        : tone === 'review'
          ? 'text-[color-mix(in_oklch,var(--review)_70%,var(--foreground))]'
          : 'text-muted-foreground'}"
    aria-hidden="true"
  >
    {#if readiness?.key === "ready"}
      <CheckCircleIcon size={15} />
    {:else if readiness?.key === "merged"}
      <GitMergeIcon size={14} />
    {:else if readiness?.key === "closed"}
      <XCircleIcon size={15} />
    {:else if readiness?.key === "draft"}
      <PencilSimpleIcon size={13} />
    {:else if readiness?.key === "workflows"}
      <ShieldAlertIcon size={15} />
    {:else if readiness?.blocked}
      <CircleAlertIcon size={15} />
    {:else}
      <ClockIcon size={14} />
    {/if}
  </span>
{/snippet}

{#snippet readinessText()}
  <div class="flex min-w-0 flex-1 flex-col">
    <h3
      class="truncate font-medium text-foreground"
      title={readiness?.headline}
    >
      {readiness?.headline}
    </h3>
    {#if readiness?.note}
      <span
        class="truncate text-xs tabular-nums text-muted-foreground"
        title={readiness.note}
      >
        {readiness.note}
      </span>
    {/if}
  </div>
{/snippet}

<aside
  class={inline
    ? "w-full text-workspace-chrome"
    : "w-[330px] shrink-0 pb-6 text-workspace-chrome"}
>
  <div
    class={inline
      ? "flex flex-col"
      : "sticky top-[38px] -mx-[11px] flex flex-col px-[11px] max-h-[calc(100vh-102px)] overflow-y-auto overscroll-contain"}
  >
    {#if !inline}
    <section class="shrink-0 border-b border-[var(--hairline)] pb-4">
      {#if !detail || !readiness}
        <div class="flex items-center gap-2.5">
          <Skeleton class="size-4 shrink-0 rounded-full bg-muted" />
          <div class="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton class="h-3.5 w-32 rounded bg-muted" />
            <Skeleton class="h-3 w-20 rounded bg-muted" />
          </div>
        </div>
      {:else}
        <div>
          <div class="flex items-start gap-2.5">
            {@render readinessGlyph()}
            {@render readinessText()}
            {#if menu}<span class="-mr-1 shrink-0">{@render menu()}</span>{/if}
          </div>
          {#if actions}{@render actions(readiness)}{/if}
        </div>
      {/if}
    </section>
    {/if}

    {#if !inline}
    <section class="mt-6">
      {#snippet reviewerCount()}
        <span class="tabular-nums text-muted-foreground">
          {approvedReviewers} of {reviewers.length} approved
        </span>
      {/snippet}
      {#snippet noReviewers()}
        <span class="text-muted-foreground">None requested</span>
      {/snippet}
      {@render sectionHead(
        "Reviewers",
        "reviewers",
        reviewersLoading
          ? undefined
          : reviewersEmpty
            ? onRequestReviewer && sectionOpen.reviewers
              ? undefined
              : noReviewers
            : reviewerCount,
        !(reviewersEmpty && !onRequestReviewer),
      )}
      <div class="-mx-2" class:hidden={!sectionOpen.reviewers}>
      {#if reviewersLoading}
        <div class="flex h-8 items-center gap-2.5 px-2">
          <Skeleton class="size-5 shrink-0 rounded-full bg-muted" />
          <Skeleton class="h-3 w-24 rounded bg-muted" />
        </div>
      {:else if reviewersLoadFailed}
        {@render loadFailure("Couldn’t load reviewers.")}
      {:else if reviewers.length === 0 && !onRequestReviewer}
      {:else}
        <ul class="flex flex-col" role="list">
          {#each reviewers as reviewer (reviewer.login)}
            {@const action = reviewerAction(reviewer)}
            {@const busy = reviewerMutation === reviewer.login}
            <li
              class="group/reviewer flex h-8 items-center gap-2.5 rounded-lg px-2 transition-colors hover:bg-[var(--wash-2)]"
            >
              {#snippet verdict()}
                <ReviewerVerdictIcon state={reviewer.state} size={10} />
              {/snippet}
              <span class="flex shrink-0" title={reviewerStateLabel(reviewer.state)}>
                <AvatarBadge badge={reviewer.state !== null ? verdict : undefined}>
                  <PrAvatar
                    name={reviewer.login}
                    url={reviewer.avatarUrl ?? ""}
                    size="size-5 text-xs"
                  />
                </AvatarBadge>
              </span>
              <span class="min-w-0 flex-1 truncate">
                {reviewer.login}
                <span class="sr-only">, {reviewerStateLabel(reviewer.state)}</span>
              </span>
              <span class="grid shrink-0 items-center justify-items-end">
                {#if action}
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={busy}
                    class="h-6 cursor-pointer gap-1 rounded-md bg-[var(--wash-3)] px-2 text-xs font-medium text-foreground opacity-0 transition-opacity hover:bg-[var(--wash-3)] focus-visible:opacity-100 pointer-fine:group-hover/reviewer:opacity-100 pointer-coarse:tap-area pointer-coarse:opacity-100"
                    aria-label={action.kind === "remove"
                      ? `Remove ${reviewer.login} as a requested reviewer`
                      : `Request another review from ${reviewer.login}`}
                    title={action.kind === "remove"
                      ? "Remove review request"
                      : "Re-request review"}
                    onclick={() => action.run(reviewer.login)}
                  >
                    {#if busy}
                      <CircleNotchIcon size={11} class="animate-spin" />
                    {:else if action.kind === "remove"}
                      <XIcon size={11} />
                    {:else}
                      <RotateIcon size={11} />
                    {/if}
                    <span class="pointer-coarse:sr-only">{action.label}</span>
                  </Button>
                {/if}
              </span>
            </li>
          {/each}
          {#if onRequestReviewer}
            <li>
              <Button
                bind:ref={reviewerTrigger}
                type="button"
                variant="ghost"
                class="flex h-8 w-full cursor-pointer items-center justify-start gap-2.5 rounded-lg px-2 py-0 font-normal transition-colors hover:bg-[var(--wash-2)]"
                aria-label="Request a reviewer"
                aria-haspopup="menu"
                aria-expanded={reviewerMenuOpen}
                onclick={() => handleReviewerMenuOpenChange(!reviewerMenuOpen)}
              >
                <span class="grid size-5 shrink-0 place-items-center text-muted-foreground">
                  {#if reviewerCandidatesLoading}
                    <CircleNotchIcon size={12} class="animate-spin" />
                  {:else}
                    <UserPlusIcon size={13} />
                  {/if}
                </span>
                <span class="min-w-0 flex-1 truncate text-left text-muted-foreground">
                  {reviewers.length === 0
                    ? "Request a reviewer"
                    : "Request another reviewer"}
                </span>
              </Button>
            </li>
          {/if}
        </ul>
      {/if}
      </div>

      {#if onRequestReviewer}
        <ReviewerRequestMenu
          bind:open={reviewerMenuOpen}
          anchor={reviewerTrigger}
          {reviewers}
          candidates={reviewerCandidates}
          loading={reviewerCandidatesLoading}
          loadFailed={reviewerCandidatesLoadFailed}
          mutation={reviewerMutation}
          onOpenChange={handleReviewerMenuOpenChange}
          onRequest={onRequestReviewer}
          onRemove={onRemoveReviewer}
        />
      {/if}
    </section>
    {/if}

    {#if hasChecksSection}
      <section class={checksGap}>
        {#snippet checksCount()}
          <span class="flex items-center gap-1.5 tabular-nums text-muted-foreground">
            {#if checksHeadline.icon === "failed"}
              <XCircleFillIcon size={13} class="shrink-0 text-(--solus-art-negative)" aria-hidden="true" />
            {:else if checksHeadline.icon === "waiting"}
              <CircleDashedIcon size={13} class="shrink-0 text-(--warning)" aria-hidden="true" />
            {:else if checksHeadline.icon === "running"}
              <DotFillIcon size={13} class="shrink-0 text-chart-2" aria-hidden="true" />
            {:else}
              <CheckCircleFillIcon size={13} class="shrink-0 text-(--solus-art-positive)" aria-hidden="true" />
            {/if}
            {checksHeadline.text}
          </span>
        {/snippet}
        {@render sectionHead("Checks", "checks", checksCount)}

        <div
          class="-mx-2"
          class:hidden={!sectionOpen.checks}
          role="group"
          aria-label="Checks"
        >
          <ul class="flex flex-col" role="list">
            {#each waitingRuns as run (run.id)}
              <li class="flex h-[30px] items-center rounded-lg transition-colors hover:bg-[var(--wash-2)]">
                <button
                  type="button"
                  disabled={!run.url}
                  class="flex h-full min-w-0 flex-1 items-center justify-start gap-2.5 overflow-hidden rounded-lg px-2 py-0 pr-3 text-left font-normal enabled:cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)]"
                  onclick={() => openWorkflowRun(run.url)}
                  title={run.url ? `Open ${run.name} on GitHub` : undefined}
                >
                  <span class="grid size-3.5 shrink-0 place-items-center" aria-hidden="true">
                    <CircleDashedIcon size={13} class="text-(--warning)" />
                  </span>
                  <span class="min-w-0 flex-1 truncate">{run.name}</span>
                  <span class="w-[48px] shrink-0 text-right text-xs whitespace-nowrap text-muted-foreground">
                    waiting
                  </span>
                </button>
              </li>
            {/each}
            {#each visibleChecks as item (item.id)}
              {@const duration = checkDuration(item)}
              {@const verdict = checkVerdict(item)}
              <li
                class="group/check flex h-[30px] items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-[var(--wash-2)]"
              >
                <button
                  type="button"
                  disabled={!item.detailsUrl}
                  class="flex h-full min-w-0 flex-1 items-center justify-start gap-2.5 overflow-hidden rounded-lg px-2 py-0 text-left font-normal enabled:cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)]"
                  onclick={() => openCheck(item)}
                  title={item.detailsUrl ? `Open details for ${item.name}` : undefined}
                >
                  <span class="grid size-3.5 shrink-0 place-items-center" aria-hidden="true">
                    {#if verdict.icon === "passed"}
                      <CheckCircleFillIcon
                        size={13}
                        class="text-(--solus-art-positive)"
                      />
                    {:else if verdict.icon === "failed"}
                      <XCircleFillIcon
                        size={13}
                        class="text-(--solus-art-negative)"
                      />
                    {:else}
                      <DotFillIcon size={13} class="text-chart-2" />
                    {/if}
                  </span>
                  <span class="min-w-0 flex-1 truncate">
                    {item.name}
                  </span>
                  <span class="sr-only">{verdict.word}</span>
                  <span
                    class="w-[48px] shrink-0 text-right text-xs whitespace-nowrap tabular-nums text-muted-foreground"
                  >
                    {duration ?? ""}
                  </span>
                </button>
                {#if verdict.icon === "failed" && onFixCheck}
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={fixingCheckId !== null}
                    class="h-6 shrink-0 cursor-pointer gap-1 rounded-md px-1.5 text-xs font-medium text-(--solus-art-negative) transition-[background-color,color,scale] hover:bg-[color:color-mix(in_srgb,var(--solus-art-negative)_10%,transparent)] hover:text-(--solus-art-negative) focus-visible:ring-[color:color-mix(in_srgb,var(--solus-art-negative)_24%,transparent)] active:scale-[0.96]"
                    aria-label={`Draft a fix for failed check ${item.name} in a session composer`}
                    title={fixingCheckId === item.id
                      ? `Preparing a fix composer for ${item.name}`
                      : `Draft a fix for ${item.name} in a session composer`}
                    onclick={() => onFixCheck(item)}
                  >
                    {#if fixingCheckId === item.id}
                      <CircleNotchIcon
                        size={11}
                        class="size-[11px] animate-spin [animation-duration:0.9s]"
                      />
                    {:else}
                      <HammerIcon size={11} class="size-[11px]" />
                    {/if}
                    Fix
                  </Button>
                {/if}
              </li>
            {/each}
          </ul>
          {#if allChecks.length > CHECKS_VISIBLE_ROWS}
            <Button
              type="button"
              variant="ghost"
              aria-expanded={showAllChecks}
              class="mt-0.5 h-7 w-full cursor-pointer justify-start rounded-lg border-0 bg-transparent px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-[var(--wash-2)] hover:text-foreground aria-expanded:bg-transparent"
              onclick={() => (showAllChecks = !showAllChecks)}
            >
              {showAllChecks ? "Show less" : `Show ${hiddenCheckCount} more`}
            </Button>
          {/if}
        </div>
      </section>
    {/if}

    <section class={filesGap}>
      {#snippet fileCount()}
        {#if filesLoading}
          <Skeleton class="h-3 w-8 rounded bg-muted" />
        {:else}
          <span class="tabular-nums text-muted-foreground">
            {changedFiles.length}
            {changedFiles.length === 1 ? "file" : "files"}
          </span>
        {/if}
      {/snippet}
      {@render sectionHead("Changed files", "files", fileCount)}

      <div class="-mx-2" class:hidden={!sectionOpen.files}>
        {#if filesLoading}
          <ul class="flex flex-col" role="list">
            {#each [0, 1, 2, 3] as i (i)}
              <li class="flex items-center gap-2.5 px-2 py-[7px]">
                <Skeleton class="size-3.5 shrink-0 rounded bg-muted" />
                <span class="flex min-w-0 flex-1 flex-col gap-1">
                  <Skeleton class="h-3 rounded bg-muted" style={`width:${70 - i * 12}%`} />
                  <Skeleton class="h-2.5 rounded bg-muted" style={`width:${50 - i * 8}%`} />
                </span>
              </li>
            {/each}
          </ul>
        {:else if filesLoadFailed}
          {@render loadFailure("Couldn’t load the changed files.")}
        {:else}
          <div role="group" aria-label="Changed files">
            <VirtualList
              items={changedFiles}
              height={filesViewportHeight}
              itemSize={fileRowSize}
              keyOf={(file) => file.path}
            >
              {#snippet children(file, _index, style)}
                <div {style}>
                  <Button
                    type="button"
                    variant="ghost"
                    class="flex h-full w-full cursor-pointer items-center justify-start gap-2.5 rounded-lg px-2 py-0 text-left text-review-file font-normal transition-colors hover:bg-[var(--wash-2)]"
                    onclick={() => onFileJump?.(file.path)}
                  >
                    <FileIcon path={file.path} size={14} />
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="min-w-0 truncate font-medium text-foreground"
                        >{fileName(file.path)}</span
                      >
                      {#if dirName(file.path)}
                        <span
                          class="min-w-0 truncate text-muted-foreground"
                          >{dirName(file.path).replace(/\/$/, "")}</span
                        >
                      {/if}
                    </span>
                    <span
                      class="flex shrink-0 items-center gap-1 font-medium tabular-nums"
                    >
                      {#if file.additions}<span
                          class="text-(--solus-diff-added-text-vivid)">+{file.additions}</span
                        >{/if}
                      {#if file.deletions}<span
                          class="text-(--solus-diff-removed-text-vivid)">−{file.deletions}</span
                        >{/if}
                    </span>
                  </Button>
                </div>
              {/snippet}
            </VirtualList>
          </div>
        {/if}
      </div>
    </section>
  </div>
</aside>
