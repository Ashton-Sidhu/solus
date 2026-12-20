<script lang="ts">
  import { BookMarked, ExternalLink, MessageSquareText as FeedbackIcon } from "@lucide/svelte";
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
  import type { QuestionRequest } from "@solus/contracts/types";
  import { requestExpiryText } from "@solus/contracts/types";
  import { localApi } from "@solus/client-core/local-api";
  import {
    PRODUCT_FEEDBACK_REPOSITORY,
    productFeedbackAnswers,
    productFeedbackBodyParts,
    productFeedbackIssueUrl,
    type ProductFeedbackAnswer,
    type ProductFeedbackAsk,
  } from "@solus/contracts/product-feedback";
  import { getWorkspaceContext } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { runHost } from "../../contexts/workspace/run-location";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import InterruptCard from "./InterruptCard.svelte";
  import { IssueOpenedIcon } from "../ui/octicons";
  import MarkdownLink from "./MarkdownLink.svelte";
  import MarkdownList from "./MarkdownList.svelte";
  import MarkdownBlockquote from "./MarkdownBlockquote.svelte";

  interface Props {
    tabId: string;
    request: QuestionRequest;
    ask: ProductFeedbackAsk;
    answer?: (questionId: string, answers: Record<string, string>) => Promise<boolean>;
  }
  let { tabId, request, ask, answer }: Props = $props();

  const session = getWorkspaceContext();
  const sess = $derived(session.sessionFor(tabId));
  const canDrive = $derived(canDriveSession(runHost(sess?.run), sess?.id, "drive.prompt"));
  let isSending = $state(false);
  const closed = $derived(!!request.expired || !canDrive || isSending);
  const parts = $derived(productFeedbackBodyParts(ask.body));
  const [repositoryOwner, repositoryName] = PRODUCT_FEEDBACK_REPOSITORY.split("/");
  const renderers = { link: MarkdownLink, list: MarkdownList, blockquote: MarkdownBlockquote };

  async function send(choice: ProductFeedbackAnswer): Promise<void> {
    if (choice.status === "approved") void localApi.openExternal(productFeedbackIssueUrl(ask));
    isSending = true;
    const answers = productFeedbackAnswers(choice);
    const answered = answer
      ? await answer(request.questionId, answers)
      : await session.controls.respondQuestion(tabId, request.questionId, answers);
    isSending = false;
    if (answered) requestInputFocus({ tabId });
  }
</script>

{#if request.expired}
  <p class="m-0 flex min-w-0 items-center gap-2 py-1 text-transcript-meta text-(--muted-foreground)" data-testid="product-feedback-card">
    <FeedbackIcon size={14} class="shrink-0" aria-hidden="true" />
    <span class="min-w-0 truncate">Feedback for Solus: {ask.title}. {requestExpiryText(request.expired)}</span>
  </p>
{:else}
  <InterruptCard type="question" title="Feedback for Solus" testId="product-feedback-card">
    {#snippet rail()}
      <span class="text-(--solus-text-tertiary)">Step 1 of 2 · Review</span>
    {/snippet}
    <div class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[0.8125rem] text-(--solus-text-secondary)" aria-label="Destination: a new public issue in {PRODUCT_FEEDBACK_REPOSITORY} on GitHub">
      <BookMarked size={14} strokeWidth={1.75} class="shrink-0 text-(--solus-text-tertiary)" aria-hidden="true" />
      <span class="min-w-0 break-all">
        {repositoryOwner}<span class="px-0.5 text-(--solus-text-tertiary)">/</span><span class="font-semibold text-(--solus-text-primary)">{repositoryName}</span>
      </span>
      <span class="shrink-0 rounded-full border border-[color-mix(in_oklch,var(--foreground)_16%,transparent)] px-1.5 text-[0.6875rem] leading-[1.125rem] font-medium text-(--solus-text-tertiary)">Public</span>
      <span class="text-(--solus-text-tertiary)">· New issue on GitHub</span>
    </div>

    <h3 class="m-0 min-w-0 text-[1.125rem] leading-snug font-semibold text-pretty break-words text-(--solus-text-primary)">{ask.title}</h3>

    <div class="flex min-w-0 items-center gap-2 text-[0.8125rem] text-(--solus-text-tertiary)">
      <span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_oklch,var(--foreground)_7%,transparent)] py-0.5 pr-2 pl-1.5 font-medium text-(--solus-text-secondary)">
        <IssueOpenedIcon size={13} />Draft
      </span>
      <span class="min-w-0 truncate">The agent wrote this from your note and this session</span>
    </div>

    <div class="mt-0.5 flex min-w-0 flex-col overflow-hidden rounded-[0.625rem] border border-[color-mix(in_oklch,var(--foreground)_12%,transparent)]">
      <div class="border-b border-[color-mix(in_oklch,var(--foreground)_10%,transparent)] bg-[color-mix(in_oklch,var(--foreground)_4%,transparent)] px-3 py-1.5 text-[0.75rem] font-medium text-(--solus-text-secondary)">Description</div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div
        class="prose max-h-72 min-w-0 overflow-auto px-3 py-2.5 [--prose-size:var(--text-sm)] [&_img]:hidden"
        role="region"
        aria-label="Issue description"
        tabindex="0"
      >
        <SvelteMarkdown source={parts.report} {renderers} sanitizeUrl={markdownSanitizeUrl} />
      </div>
      {#if parts.facts}
        <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-[color-mix(in_oklch,var(--foreground)_10%,transparent)] px-3 py-1.5 text-[0.75rem] text-(--solus-text-tertiary)">
          <span class="min-w-0 font-mono break-words">{parts.facts}</span>
          <span class="ml-auto shrink-0">Added by Solus</span>
        </div>
      {/if}
    </div>

    {#snippet footer()}
      <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <p class="m-0 min-w-0 flex-1 basis-48 text-[0.75rem] leading-4 text-pretty text-(--solus-text-tertiary)">
          Step 2: you submit it on GitHub. Nothing is sent before that.
        </p>
        <div class="ml-auto flex shrink-0 items-center gap-1">
          <button type="button" class="interrupt-pill is-text" disabled={closed} onclick={() => void send({ status: "declined" })}>Don't send</button>
          <button type="button" class="interrupt-pill is-filled" disabled={closed} onclick={() => void send({ status: "approved" })}>
            Open draft on GitHub
            <ExternalLink size={13} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </div>
    {/snippet}
  </InterruptCard>
{/if}
