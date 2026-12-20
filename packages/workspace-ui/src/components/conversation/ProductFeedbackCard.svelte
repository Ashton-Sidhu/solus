<script lang="ts">
  import { MessageSquareText as FeedbackIcon } from "@lucide/svelte";
  import type { QuestionRequest } from "@solus/contracts/types";
  import { requestExpiryText } from "@solus/contracts/types";
  import { localApi } from "@solus/client-core/local-api";
  import {
    PRODUCT_FEEDBACK_REPOSITORY,
    productFeedbackAnswers,
    productFeedbackIssueUrl,
    type ProductFeedbackAnswer,
    type ProductFeedbackAsk,
  } from "@solus/contracts/product-feedback";
  import { getWorkspaceContext } from "../../contexts";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { runHost } from "../../contexts/workspace/run-location";
  import { requestInputFocus } from "../../lib/inputFocus";
  import InterruptCard from "./InterruptCard.svelte";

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
    <span class="min-w-0 truncate">Send feedback to Solus? {requestExpiryText(request.expired)}</span>
  </p>
{:else}
  <InterruptCard type="question" title="Send feedback to Solus?" testId="product-feedback-card">
    <p class="m-0 text-sm leading-[1.3125rem] text-pretty text-(--solus-text-secondary)">
      Approve to open a new public issue in {PRODUCT_FEEDBACK_REPOSITORY} on GitHub with this report. You submit it there. Nothing is sent before you approve.
    </p>
    <div class="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-(--solus-surface-hover) p-2.5">
      <p class="m-0 min-w-0 text-sm font-medium break-words text-(--solus-text-primary)">{ask.title}</p>
      <pre class="m-0 max-h-64 min-w-0 overflow-auto font-sans text-[0.8125rem] leading-5 break-words whitespace-pre-wrap text-(--solus-text-secondary)" tabindex="0" aria-label="Report">{ask.body}</pre>
    </div>
    {#snippet footer()}
      <div class="flex min-w-0 items-center justify-end gap-1">
        <button type="button" class="interrupt-pill is-text" disabled={closed} onclick={() => void send({ status: "declined" })}>Don't send</button>
        <button type="button" class="interrupt-pill is-filled" disabled={closed} onclick={() => void send({ status: "approved" })}>Open on GitHub</button>
      </div>
    {/snippet}
  </InterruptCard>
{/if}
