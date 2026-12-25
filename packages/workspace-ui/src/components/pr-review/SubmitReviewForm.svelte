<script lang="ts">
  import ReviewComposer from "../ui/review-composer/ReviewComposer.svelte";
  import type { PrReviewTarget, PrReviewVerdict } from "@solus/contracts/providers";
  import type { DraftReview, DraftReviewComment } from "@solus/contracts/providers";
  import type { ReviewDrafts } from "../review/lib/review-drafts.svelte";
  import { toasts } from "../../lib/toasts";
  import { useKeybinding, useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { Button } from "../ui/button";
  import type { PrFixFeedback } from "./lib/pr-input-drafts";

  let {
    pr,
    reviewDrafts,
    event = $bindable("COMMENT"),
    onClose,
    onSubmitted,
    submitReview,
    onDraftFixes,
    supportedVerdicts,
    allowedVerdicts,
  }: {
    pr: PrReviewTarget;
    reviewDrafts: ReviewDrafts;
    event?: DraftReview["event"];
    onClose: () => void;
    onSubmitted: () => void;
    submitReview: (review: DraftReview) => Promise<void>;
    onDraftFixes?: (feedback: PrFixFeedback) => void | Promise<void>;
    supportedVerdicts: PrReviewVerdict[];
    allowedVerdicts: PrReviewVerdict[];
  } = $props();
  const drafts = $derived(reviewDrafts.drafts);
  const body = $derived(reviewDrafts.summary);
  let composer = $state<ReturnType<typeof ReviewComposer> | null>(null);
  const summary = $derived(composer?.getMarkdown() ?? body.trim());

  const EVENTS: {
    id: DraftReview["event"];
    label: string;
  }[] = [
    { id: "COMMENT", label: "Comment" },
    { id: "APPROVE", label: "Approve" },
    { id: "REQUEST_CHANGES", label: "Request changes" },
  ];
  const eventVerdict = (reviewEvent: DraftReview["event"]): PrReviewVerdict =>
    reviewEvent === "APPROVE"
      ? "approve"
      : reviewEvent === "REQUEST_CHANGES"
        ? "request-changes"
        : "comment";
  const shownEvents = $derived(
    EVENTS.filter((reviewEvent) => supportedVerdicts.includes(eventVerdict(reviewEvent.id))),
  );
  const availableEvents = $derived(
    shownEvents.filter((reviewEvent) => allowedVerdicts.includes(eventVerdict(reviewEvent.id))),
  );
  const choices = $derived(shownEvents.map((reviewEvent) => ({
    value: reviewEvent.id,
    label: reviewEvent.label,
    kind: eventVerdict(reviewEvent.id),
    disabled: !allowedVerdicts.includes(eventVerdict(reviewEvent.id)),
    disabledReason: !allowedVerdicts.includes(eventVerdict(reviewEvent.id))
      ? `Authors can't ${reviewEvent.label.toLowerCase()} on their own pull request` : undefined,
  })));
  let submitting = $state(false);

  $effect(() => {
    if (!availableEvents.some((reviewEvent) => reviewEvent.id === event)) {
      event = availableEvents[0]?.id ?? "COMMENT";
    }
  });

  async function submit(draftFixes = false) {
    if (!canSubmit) return;
    submitting = true;
    const submittedDraft = reviewDrafts;
    const clearSubmitted = submittedDraft.captureSubmission();
    const feedback = {
      body: summary,
      comments: drafts.map((draft) => ({ ...draft })),
    };
    const comments: DraftReviewComment[] = drafts.map((d) => {
      const comment: DraftReviewComment = {
        path: d.path,
        line: d.line,
        side: d.side === "old" ? "LEFT" : "RIGHT",
        body: d.body,
      };
      if (d.startLine !== undefined) comment.startLine = d.startLine;
      return comment;
    });
    const review: DraftReview = { body: summary, event, commitId: pr.headSha, baseSha: pr.baseSha, comments };
    try {
      await submitReview(review);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toasts.error("Submit failed", { description: message });
      return;
    } finally {
      submitting = false;
    }
    const clearing = clearSubmitted();
    onSubmitted();
    onClose();
    toasts.success("Review submitted");
    await clearing;
    if (submittedDraft.saveFailed) {
      toasts.error("The saved review draft could not be cleared");
    }
    if (draftFixes) {
      try {
        await onDraftFixes?.(feedback);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        toasts.error("Review submitted, but the fix draft couldn't be prepared", {
          description: message,
        });
      }
    }
  }

  const needsContent = $derived(event !== "APPROVE" && drafts.length === 0);
  const hasContent = $derived(summary.length > 0);
  const canSubmit = $derived(reviewDrafts.ready && !submitting && !composer?.isUploading() && (!needsContent || hasContent));

  useScope("pr-review", { exclusive: true });
  useKeybinding("pr-review.approve", () => {
    if (!allowedVerdicts.includes("approve")) return;
    if (event !== "APPROVE") {
      event = "APPROVE";
      return;
    }
    if (canSubmit) void submit();
  });
</script>

{#if !reviewDrafts.ready}
  <div class="flex items-center gap-3 p-4 text-workspace-chrome">
    {#if reviewDrafts.loadFailed}
      <p role="alert">Could not load the review draft.</p>
      <Button variant="outline" size="sm" onclick={() => void reviewDrafts.load()}>Retry</Button>
    {:else}
      <p role="status">Loading the review draft…</p>
    {/if}
  </div>
{:else}
  <ReviewComposer
    bind:this={composer}
    bind:value={event}
    bind:body={() => body, (value) => (reviewDrafts.summary = value)}
    {choices}
    busy={submitting}
    {canSubmit}
    {needsContent}
    onSubmit={() => void submit()}
  >
    {#snippet comments()}
      {#if drafts.length > 0}
        <ul
          aria-label="{drafts.length} line {drafts.length === 1 ? 'comment' : 'comments'} included"
          class="flex max-h-48 flex-col gap-1 overflow-y-auto overscroll-contain"
        >
          {#each drafts as d (d.id)}
            <li class="flex min-w-0 items-baseline gap-2 px-1 py-1 text-workspace-chrome" title="{d.path}:{d.line}&#10;{d.body}">
              <span class="max-w-[40%] shrink-0 truncate font-mono text-muted-foreground">{d.path.split("/").pop()}:{d.line}</span>
              <span class="line-clamp-2 min-w-0 flex-1 break-words text-foreground">{d.body}</span>
            </li>
          {/each}
        </ul>
      {/if}

    {/snippet}
    {#snippet hint()}
      {#if needsContent && !hasContent}Add a summary or a line comment{/if}
    {/snippet}
    {#snippet actions()}
      {#if event === "REQUEST_CHANGES" && !pr.headRepo.isFork && onDraftFixes}
        <Button variant="outline" size="sm" disabled={!canSubmit} onclick={() => void submit(true)}>
          Submit & draft fixes
        </Button>
      {/if}
    {/snippet}
  </ReviewComposer>
  {#if reviewDrafts.saveFailed}
    <div class="flex items-center gap-3 px-4 pb-4 text-workspace-chrome">
      <p role="alert">Could not save the review draft.</p>
      <Button variant="outline" size="sm" onclick={() => void reviewDrafts.persist()}>Retry</Button>
    </div>
  {/if}
{/if}
