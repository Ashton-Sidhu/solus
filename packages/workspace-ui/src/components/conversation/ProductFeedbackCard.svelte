<script lang="ts">
  import { ExternalLink, MessageSquareText as FeedbackIcon } from "@lucide/svelte";
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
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
  const renderers = { link: MarkdownLink, list: MarkdownList, blockquote: MarkdownBlockquote };

  async function send(choice: ProductFeedbackAnswer): Promise<void> {
    if (choice.status === "approved" && !ask.login) void localApi.openExternal(productFeedbackIssueUrl(ask));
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
  <InterruptCard type="question" title="Send feedback to Solus" testId="product-feedback-card">
    <div class="flex min-w-0 flex-col gap-1">
      <h3 class="interrupt-title min-w-0 break-words">{ask.title}</h3>
      <p class="m-0 flex min-w-0 items-start gap-1.5 text-transcript-meta text-pretty text-(--solus-text-secondary)">
        <IssueOpenedIcon size={12} class="mt-[0.1875rem] shrink-0" />
        <span class="min-w-0">
          {#if ask.login}
            Files a public issue in {PRODUCT_FEEDBACK_REPOSITORY} as @{ask.login}
          {:else}
            Opens a public issue in {PRODUCT_FEEDBACK_REPOSITORY} on GitHub for you to submit
          {/if}
        </span>
      </p>
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="prose mt-1 max-h-80 min-w-0 overflow-auto border-t border-(--solus-tx-divider) pt-3 [--prose-ink:var(--solus-text-secondary)] [--prose-size:var(--text-caption)] [&_:is(h1,h2,h3,h4,h5,h6)]:mt-[1em] [&_:is(h1,h2,h3,h4,h5,h6)]:mb-[0.25em] [&_:is(h1,h2,h3,h4,h5,h6)]:text-[1em] [&_img]:hidden"
      role="region"
      aria-label="Issue description"
      tabindex="0"
    >
      <SvelteMarkdown source={ask.body} {renderers} sanitizeUrl={markdownSanitizeUrl} />
    </div>
    {#snippet footer()}
      <div class="flex min-w-0 items-center justify-end gap-1">
        <button type="button" class="interrupt-pill is-text" disabled={closed} onclick={() => void send({ status: "declined" })}>Don't send</button>
        <button type="button" class="interrupt-pill is-filled" disabled={closed} onclick={() => void send({ status: "approved" })}>
          {#if ask.login}
            {isSending ? "Sending…" : "Send"}
          {:else}
            Open on GitHub
            <ExternalLink size={13} aria-hidden="true" />
          {/if}
        </button>
      </div>
    {/snippet}
  </InterruptCard>
{/if}
