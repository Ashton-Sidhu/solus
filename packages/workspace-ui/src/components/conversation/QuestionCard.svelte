<script module lang="ts">
  import type { QuestionRequest } from "@solus/contracts/types";

  type QState = { selections: string[]; files: File[]; showsContext: boolean };
  const drafts = new WeakMap<QuestionRequest, { states: Record<string, QState>; index: number }>();
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { on } from "svelte/events";
  import { getOwnerWindow } from "../../lib/owner-window";
  import { localApi } from "@solus/client-core/local-api";
  import { fly } from "svelte/transition";
  import { Check as CheckIcon, Paperclip, PenLine as WriteIcon, X } from "@lucide/svelte";
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import CodeBlock from "../ui/CodeBlock.svelte";
  import CodeSpan from "../ui/CodeSpan.svelte";
  import { sessionUrlExtensions } from "./lib/markdown-extensions";
  import MarkdownLink from "./MarkdownLink.svelte";
  import MarkdownList from "./MarkdownList.svelte";
  import MarkdownBlockquote from "./MarkdownBlockquote.svelte";
  import TranscriptTable from "./TranscriptTable.svelte";
  import InterruptCard from "./InterruptCard.svelte";
  import { Textarea } from "../ui/textarea";
  import { Button } from "../ui/button";
  import { getWorkspaceContext, hosts } from "../../contexts";
  import { LOCAL_SERVER_ID } from "@solus/client-core/known-host";
  import { attachmentUploads, uploadFileObjects } from "../input/lib/attachment-uploads.svelte";
  import { attachmentFilesFromDataTransfer } from "../../lib/asset-upload";
  import {
    formatWaiting,
    inlineCodeParts,
    optionLabelParts,
  } from "./lib/interrupt";
  import { formatAnswer, isVerbatimPreview, previewMarkdown, questionKey, questionParts, questionTakesAttachments } from "@solus/contracts/question-answer";
  import { secretPageUrl } from "@solus/contracts/secret-request";
  import { AGENT_LABELS, requestExpiryText, type AgentId, type QuestionItem } from "@solus/contracts/types";
  import { liveActivityClock } from "../../lib/shared-clock";
  import { conversationIsVisible } from "./lib/conversation-visibility";
  import { presenceStore } from "../../contexts/presence/presence.store.svelte";
  import { canDriveSession } from "../../contexts/sharing/resource-roles";
  import { answersTurn, othersTurnLabel } from "../presence/lib/actor-name";
  import RemindTurnAuthor from "./RemindTurnAuthor.svelte";
  import { runHost } from "../../contexts/workspace/run-location";
  import { formatComboText } from "../../lib/keybindings/match";
  import { providerMark } from "../insights/lib/provider";

  const deferKey = formatComboText({ alt: true, code: "Enter" });
  const submitKey = formatComboText({ mod: true, code: "Enter" });

  interface Props {
    tabId: string;
    request: QuestionRequest;
    provider?: AgentId | null;
    respond?: (questionId: string, answers: Record<string, string>) => Promise<boolean> | void;
    shortcuts?: boolean;
  }

  let { tabId, request, provider = null, respond, shortcuts = true }: Props = $props();

  const bodyRenderers = { code: CodeBlock, codespan: CodeSpan, link: MarkdownLink, list: MarkdownList, blockquote: MarkdownBlockquote };
  const previewRenderers = { ...bodyRenderers, table: TranscriptTable };

  const session = getWorkspaceContext();
  const sess = $derived(session.sessionFor(tabId));
  const self = $derived(sess ? presenceStore.currentUserId(runHost(sess.run)) : null);
  const mayApprove = $derived(canDriveSession(runHost(sess?.run), sess?.id, "drive.approve"));
  const waitsOnAuthor = $derived(mayApprove && !answersTurn(request.turnAuthor, self));
  const canDrive = $derived(mayApprove && !waitsOnAuthor);
  const serverId = $derived(runHost(sess?.run) ?? LOCAL_SERVER_ID);
  const canAttach = $derived(
    questionTakesAttachments(request) && !respond &&
    hosts.get(serverId)?.capabilityRecord?.attachUpload === true &&
    canDriveSession(serverId, sess?.id, "drive.prompt"),
  );
  const agentName = $derived(provider ? AGENT_LABELS[provider] : "the agent");
  const othersTurn = $derived(othersTurnLabel(request.turnAuthor, self));
  const eyebrow = $derived(
    `${request.serverName ?? othersTurn ?? (agentName === "the agent" ? "The agent" : agentName)} asks${request.responseMode === "message" ? " · turn continues" : ""}`,
  );

  let states = $state<Record<string, QState>>({});
  let currentIndex = $state(0);
  let responded = $state(false);
  let isUploading = $state(false);
  let attachmentError = $state("");
  let answerField = $state<HTMLTextAreaElement | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);
  const closed = $derived(responded || isUploading || !!request.expired);
  let askedAt = $state(Date.now());
  let now = $state(Date.now());

  const requestId = $derived(request.questionId);
  $effect(() => {
    void requestId;
    const draft = untrack(() => drafts.get(request));
    states = draft?.states ?? {};
    currentIndex = draft?.index ?? 0;
    responded = false;
    isUploading = false;
    attachmentError = "";
    askedAt = Date.now();
  });

  let contextField = $state<HTMLDivElement | null>(null);
  let contextIsClamped = $state(false);

  $effect(() => {
    const field = contextField;
    void parts.context;
    if (!field || showsContext) return;
    const measure = () => { contextIsClamped = field.scrollHeight - field.clientHeight > 1; };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(field);
    return () => observer.disconnect();
  });

  const onScreen = conversationIsVisible();
  $effect(() => {
    if (closed || !onScreen()) return;
    return liveActivityClock.subscribe((value) => { now = value; });
  });

  const total = $derived(request.questions.length);
  const currentQuestion = $derived(request.questions[currentIndex]);
  const files = $derived(currentQuestion ? states[questionKey(currentQuestion)]?.files ?? [] : []);
  const isFirst = $derived(currentIndex === 0);
  const isLast = $derived(currentIndex === total - 1);
  const hasOptions = $derived((currentQuestion?.options.length ?? 0) > 0);
  const parts = $derived(questionParts(currentQuestion?.question ?? ""));
  const showsContext = $derived(currentQuestion ? states[questionKey(currentQuestion)]?.showsContext === true : false);
  const questionHeader = $derived(
    currentQuestion?.header?.trim() && currentQuestion.header.trim() !== currentQuestion.question.trim() ? currentQuestion.header.trim() : "",
  );
  const title = $derived(questionHeader ? `${eyebrow} · ${questionHeader}` : eyebrow);
  const mark = $derived(request.serverName || othersTurn ? null : providerMark(provider));
  const isMcpRequest = $derived(
    request.kind === "mcp_form" || request.kind === "mcp_url"
  );
  const isRefusable = $derived(isMcpRequest && !request.agentAnswerableForm);
  const refusal = $derived(request.canCancel && !request.canDecline ? "cancel" : "decline");
  const link = $derived(request.kind === "mcp_url" && request.url ? secretPageUrl(request.url) : null);
  const canAccept = $derived(request.kind !== "mcp_url" || link !== null);
  const primaryLabel = $derived(
    request.kind === "mcp_url" ? "Open" : isLast ? "Send" : "Next"
  );
  const waiting = $derived(formatWaiting(now - askedAt));

  const trail = $derived(
    request.questions
      .slice(0, currentIndex)
      .map((question, index) => ({ question, index, answer: answerFor(question) })),
  );

  const previewOption = $derived.by(() => {
    const q = currentQuestion;
    if (!q) return null;
    const selections = getSelections(q);
    return (
      q.options.find((o) => selections.includes(o.label) && o.preview?.trim()) ??
      q.options.find((o) => o.preview?.trim()) ??
      null
    );
  });

  function getSelections(q: QuestionItem): string[] {
    return states[questionKey(q)]?.selections ?? [];
  }

  function getRemark(q: QuestionItem): string {
    return request.remarks?.[questionKey(q)] ?? "";
  }

  function ensureState(q: QuestionItem): QState {
    const key = questionKey(q);
    if (!states[key]) {
      states[key] = { selections: [], files: [], showsContext: false };
    }
    return states[key];
  }

  function toggleOption(q: QuestionItem, label: string) {
    if (closed || !canDrive) return;
    const s = ensureState(q);
    if (!q.multiSelect) {
      s.selections = s.selections.includes(label) ? [] : [label];
    } else {
      s.selections = s.selections.includes(label)
        ? s.selections.filter((l) => l !== label)
        : [...s.selections, label];
    }
  }

  function isSelected(q: QuestionItem, label: string): boolean {
    return getSelections(q).includes(label);
  }

  function answerFor(q: QuestionItem, paths?: string[]): string {
    return formatAnswer(getSelections(q).join(", "), getRemark(q), paths);
  }

  function goPrev() {
    if (closed || isFirst) return;
    currentIndex -= 1;
  }

  function goTo(index: number) {
    if (closed) return;
    currentIndex = index;
  }

  function goNext() {
    if (closed) return;
    if (isLast) {
      handleSubmit();
    } else {
      currentIndex += 1;
    }
  }

  function handleSubmit() {
    if (closed || !canDrive || !request || !canAccept) return;
    if (link) void localApi.openExternal(link.href);
    handleAction("accept");
  }

  async function handleAction(action: "accept" | "decline" | "cancel") {
    if (closed || !canDrive || !request) return;
    const questionId = request.questionId;
    const api = session.apiFor(tabId);
    const ctx = session.ctxFor(tabId);
    const remainsCurrent = () => request.questionId === questionId && !request.expired &&
      canDrive && session.apiFor(tabId) === api && session.sessionFor(tabId)?.id === ctx.session.sessionId;
    const answers: Record<string, string> = {};
    if (isMcpRequest) {
      answers.__action = action;
    }
    if (action === "accept") {
      try {
        for (const q of request.questions) {
          const files = states[questionKey(q)]?.files ?? [];
          const paths: string[] = [];
          for (const file of files) {
            if (!canAttach || !remainsCurrent()) return;
            isUploading = true;
            attachmentError = "";
            const [upload] = await uploadFileObjects(api, ctx, serverId, [file]);
            if (!upload) throw new Error("Could not start the upload.");
            const outcome = await attachmentUploads.landed(upload);
            if (outcome.status === "failed") {
              attachmentUploads.cancel(upload.id);
              throw new Error(outcome.message);
            }
            paths.push(outcome.attachment.path);
            if (!remainsCurrent()) return;
          }
          answers[questionKey(q)] = answerFor(q, paths);
        }
      } catch (error) {
        if (remainsCurrent()) attachmentError = error instanceof Error ? error.message : "Could not upload the attachment.";
        return;
      } finally {
        if (request.questionId === questionId) isUploading = false;
      }
    }
    responded = true;
    sendAnswers(answers);
  }

  function handleDefer() {
    if (closed || !canDrive || !request) return;
    if (isRefusable) {
      void handleAction(refusal);
      return;
    }
    responded = true;
    const answers: Record<string, string> = {};
    if (isMcpRequest) answers.__action = "accept";
    for (const q of request.questions) answers[questionKey(q)] = "";
    sendAnswers(answers, true);
  }

  function sendAnswers(answers: Record<string, string>, dismissed = false) {
    if (!respond) drafts.set(request, { states, index: currentIndex });
    const result = respond
      ? respond(request.questionId, answers)
      : dismissed
        ? session.controls.dismissQuestion(tabId, request.questionId, answers, request.questions.flatMap((q) => states[questionKey(q)]?.files ?? []))
        : session.controls.respondQuestion(tabId, request.questionId, answers);
    if (result) void result.then((answered) => {
      if (answered === false) responded = false;
    }).catch(() => { responded = false; });
  }

  const keysActive = $derived(shortcuts && canDrive && tabId === session.activeTabId);

  function handleKeydown(e: KeyboardEvent) {
    if (!keysActive || closed || !request) return;
    const target = e.target instanceof HTMLElement ? e.target : null;
    const tag = target?.tagName;
    const typing =
      tag === "TEXTAREA" ||
      tag === "INPUT" ||
      target?.isContentEditable === true;

    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      handleSubmit();
      return;
    }

    if (e.altKey && e.key === "Enter") {
      e.preventDefault();
      handleDefer();
      return;
    }

    if (typing) return;

    if (e.key === "ArrowRight") {
      e.preventDefault();
      goNext();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      goPrev();
    } else if (/^[1-9]$/.test(e.key)) {
      const idx = parseInt(e.key, 10) - 1;
      const q = currentQuestion;
      if (q && idx < q.options.length) {
        e.preventDefault();
        toggleOption(q, q.options[idx].label);
      }
    }
  }

  const ownerWindow = getOwnerWindow();
  $effect(() => on(ownerWindow, "keydown", handleKeydown));
</script>

{#snippet answerRow(isInList: boolean)}
  <div class:is-in-list={isInList} class="answer-row flex items-start gap-3 px-3 py-1.5 pointer-coarse:py-2.5 [--rc-mic-top:50%] [--rc-mic-right:-0.25rem]">
    <span class="answer-mark" aria-hidden="true"><WriteIcon size={16} /></span>
    <Textarea
      bind:ref={answerField}
      name="question-answer"
      aria-label="Your answer"
      value={getRemark(currentQuestion)}
      placeholder={hasOptions ? "Something else…" : "Write your answer…"}
      disabled={closed}
      rows={1}
      mic
      class="max-h-[7.5rem] min-h-0 mr-8 rounded-none border-0 bg-transparent p-0 text-sm leading-5! font-normal shadow-none placeholder:leading-relaxed! focus-visible:ring-0 dark:bg-transparent"
      oninput={(e) => {
        (request.remarks ??= {})[questionKey(currentQuestion)] = (e.target as HTMLTextAreaElement).value;
      }}
      onpaste={(event) => {
        if (!canAttach || closed) return;
        const pasted = attachmentFilesFromDataTransfer(event.clipboardData);
        if (pasted.length === 0) return;
        event.preventDefault();
        ensureState(currentQuestion).files.push(...pasted);
        attachmentError = "";
      }}
    />
    {#if canAttach}
      <input
        bind:this={fileInput}
        type="file"
        multiple
        class="hidden"
        disabled={closed}
        onchange={(event) => {
          const input = event.currentTarget;
          ensureState(currentQuestion).files.push(...Array.from(input.files ?? []));
          input.value = "";
          attachmentError = "";
          answerField?.focus();
        }}
      />
      <Button
        variant="ghost"
        size="icon-xs"
        disabled={closed}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => fileInput?.click()}
        aria-label="Attach files to answer"
        title="Attach files"
        class="-my-1.5 size-7 shrink-0 self-center rounded-full text-(--solus-mic-color) hover:bg-(--solus-mic-bg) hover:text-(--solus-mic-color)"
      ><Paperclip size={14} /></Button>
    {/if}
  </div>
{/snippet}

<InterruptCard
  type="question"
  {title}
  {mark}
  blocking={request.responseMode !== "message"}
  testId="question-card"
>
  {#snippet rail()}
    {#if total > 1}<span>{currentIndex + 1} of {total}</span>{/if}
    <span>{waiting}</span>
  {/snippet}

  {#if currentQuestion}
    {#key currentIndex}
      <div in:fly={{ y: 4, duration: 140 }} class="flex min-w-0 flex-col gap-2">
        <div class="flex min-w-0 flex-col gap-1">
          {#if trail.length > 0}
            {#each trail as entry (entry.index)}
              <button
                type="button"
                class="trail-row flex w-full items-baseline gap-2 overflow-hidden text-left text-transcript-meta text-(--muted-foreground)"
                disabled={closed}
                onclick={() => goTo(entry.index)}
              >
                <CheckIcon size={11} class="trail-check shrink-0 self-center {entry.answer ? '' : 'invisible'}" />
                <span class="min-w-0 truncate">{entry.question.question}</span>
                <span class="min-w-0 truncate {entry.answer ? 'text-(--solus-text-secondary)' : 'italic'}">{entry.answer || "Skipped"}</span>
              </button>
            {/each}
            <div class="interrupt-divider my-2" aria-hidden="true"></div>
          {/if}

          <div class="prose prose-question interrupt-title min-w-0" class:question-ask={parts.context !== ""}>
            <SvelteMarkdown
              source={parts.ask}
              options={{ breaks: true }}
              renderers={bodyRenderers}
              extensions={sessionUrlExtensions(parts.ask)}
              sanitizeUrl={markdownSanitizeUrl}
            />
          </div>

          {#if parts.context}
            <div
              bind:this={contextField}
              class="prose prose-question mt-1 min-w-0 [--prose-ink:var(--solus-text-secondary)] [--prose-size:var(--text-sm)] {showsContext ? '' : 'line-clamp-2'}"
              data-testid="question-context"
            >
              <SvelteMarkdown
                source={parts.context}
                options={{ breaks: true }}
                renderers={bodyRenderers}
                extensions={sessionUrlExtensions(parts.context)}
                sanitizeUrl={markdownSanitizeUrl}
              />
            </div>
            {#if showsContext || contextIsClamped}
              <button
                type="button"
                class="context-toggle self-start text-transcript-meta"
                aria-expanded={showsContext}
                onclick={() => {
                  const state = ensureState(currentQuestion);
                  state.showsContext = !state.showsContext;
                }}
              >{showsContext ? "Less" : "Details"}</button>
            {/if}
          {/if}

          {#if request.kind === "mcp_url" && request.url}
            <div class="font-mono text-transcript-meta leading-relaxed break-all text-(--muted-foreground)">
              {request.url}
            </div>
          {/if}

          {#if currentQuestion.multiSelect && hasOptions}
            <p class="m-0 text-transcript-meta text-(--muted-foreground)">Select all that apply.</p>
          {/if}
        </div>

        {#if hasOptions}
          <div class="option-list flex flex-col">
            <div class="flex flex-col" role={currentQuestion.multiSelect ? "group" : "radiogroup"}>
              {#each currentQuestion.options as opt, i (opt.label)}
                {@const selected = isSelected(currentQuestion, opt.label)}
                {@const label = optionLabelParts(opt.label)}
                <button
                  type="button"
                  class="option-row flex items-start gap-3 px-3 py-1.5 text-left pointer-coarse:py-2.5"
                  class:is-selected={selected}
                  title={!selected && opt.description ? opt.description : undefined}
                  role={currentQuestion.multiSelect ? "checkbox" : "radio"}
                  aria-checked={selected}
                  disabled={closed || !canDrive}
                  onclick={() => toggleOption(currentQuestion, opt.label)}
                >
                  <span
                    class="option-mark"
                    class:is-check={currentQuestion.multiSelect}
                    class:is-on={selected}
                    aria-hidden="true"
                  >
                    {#if currentQuestion.multiSelect}<CheckIcon size={10} strokeWidth={3} />{/if}
                  </span>
                  <span class="flex min-w-0 flex-1 {selected ? 'flex-col gap-px' : 'items-baseline gap-2.5'}">
                    <span class="option-label text-sm leading-5 {selected ? '' : 'max-w-full shrink-0 truncate'}">
                      {#each inlineCodeParts(label.text) as part, p (p)}
                        {#if part.code}<code class="option-code">{part.text}</code
                          >{:else}{part.text}{/if}
                      {/each}{#if label.note}<span class="option-note"
                          >{label.note}</span
                        >{/if}
                    </span>
                    {#if opt.description}
                      <span
                        class="text-[0.8125rem] leading-[1.1875rem] {selected
                          ? 'text-pretty text-(--solus-text-secondary)'
                          : 'min-w-0 truncate text-(--muted-foreground)'}"
                      >
                        {#each inlineCodeParts(opt.description) as part, p (p)}
                          {#if part.code}<code class="option-code">{part.text}</code
                            >{:else}{part.text}{/if}
                        {/each}
                      </span>
                    {/if}
                  </span>
                  <span class="option-index shrink-0 pointer-coarse:hidden">{i + 1}</span>
                </button>
              {/each}
            </div>
            {#if canDrive && !request.expired}{@render answerRow(true)}{/if}
          </div>
        {/if}

        {#if previewOption?.preview}
          <div class="interrupt-payload" data-testid="question-preview">
            <div class="interrupt-payload-bar">
              <span class="interrupt-payload-label">{previewOption.label}</span>
            </div>
            {#if isVerbatimPreview(previewOption.preview)}
              <div
                class="max-h-[18rem] overflow-auto px-3.5 pt-1 pb-2.5 font-mono text-transcript-meta leading-relaxed text-(--solus-text-secondary) [&_code]:!bg-transparent [&_code]:!p-0 [&_pre]:m-0 [&_pre]:!bg-transparent [&_pre]:!p-0 [&_pre]:whitespace-pre"
              >
                <SvelteMarkdown
                  source={previewMarkdown(previewOption.preview)}
                  renderers={{ link: MarkdownLink }}
                  sanitizeUrl={markdownSanitizeUrl}
                />
              </div>
            {:else}
              <div
                class="prose prose-question max-h-[18rem] min-w-0 overflow-auto px-3.5 pt-1 pb-2.5 [--prose-size:var(--text-caption)]"
              >
                <SvelteMarkdown
                  source={previewOption.preview}
                  renderers={previewRenderers}
                  sanitizeUrl={markdownSanitizeUrl}
                />
              </div>
            {/if}
          </div>
        {/if}

        {#if canDrive && !request.expired}
          {#if !hasOptions && request.kind !== "mcp_url"}{@render answerRow(false)}{/if}
          {#if canAttach && (files.length || isUploading || attachmentError)}
            <div class="flex flex-wrap items-center gap-1.5 pl-10">
              {#each files as file, index}
                <span class="flex max-w-[11.25rem] items-center gap-1 rounded-[0.625rem] bg-[color-mix(in_oklch,var(--foreground)_5%,transparent)] py-0.5 pr-1 pl-2 text-xs text-(--solus-text-secondary)">
                  <span class="min-w-0 truncate">{file.name}</span>
                  <button
                    type="button"
                    disabled={closed}
                    aria-label={`Remove ${file.name}`}
                    onclick={() => {
                      ensureState(currentQuestion).files.splice(index, 1);
                      answerField?.focus();
                    }}
                    class="flex shrink-0 cursor-pointer items-center rounded text-(--solus-text-tertiary) hover:text-(--solus-text-primary) focus-visible:text-(--solus-text-primary) focus-visible:outline-none disabled:cursor-not-allowed pointer-coarse:min-h-11"
                  ><X size={12} /></button>
                </span>
              {/each}
              {#if isUploading}
                <span role="status" class="text-transcript-meta text-(--muted-foreground)">Uploading…</span>
              {:else if attachmentError}
                <span role="alert" class="text-transcript-meta text-(--destructive)">{attachmentError}</span>
              {/if}
            </div>
          {/if}
        {/if}
      </div>
    {/key}
  {/if}

  {#snippet footer()}
    <div class="flex items-center justify-end gap-1">
      {#if !isFirst && !closed}
        <button type="button" class="interrupt-pill is-text mr-auto -ml-2" onclick={goPrev}>
          Back
          <span class="interrupt-key">←</span>
        </button>
      {/if}
      {#if request.expired}
        <span class="text-transcript-meta text-(--muted-foreground)" data-testid="question-expired">{requestExpiryText(request.expired)}</span>
      {:else if waitsOnAuthor && request.turnAuthor}
        <RemindTurnAuthor author={request.turnAuthor} remind={() => session.controls.remindTurnAuthor(tabId, request.questionId)} />
      {:else if !canDrive}
        <span class="text-transcript-meta text-(--muted-foreground)">Waiting for an editor</span>
      {:else}
        <button type="button" class="interrupt-pill is-text" disabled={closed} onclick={handleDefer}>
          {isRefusable
            ? refusal === "cancel" ? "Cancel" : "Decline"
            : request.responseMode === "message" ? "Dismiss" : `Let ${agentName} decide`}
          <span class="interrupt-key">{deferKey}</span>
        </button>
        <button type="button" class="interrupt-pill is-filled" disabled={closed || !canAccept} onclick={goNext}>
          {#if responded}
            <CheckIcon size={12} strokeWidth={2.5} />
            Answered
          {:else}
            {primaryLabel}
            <span class="interrupt-key">{isLast ? submitKey : "→"}</span>
          {/if}
        </button>
      {/if}
    </div>
  {/snippet}
</InterruptCard>

<style>
  .trail-row {
    border: none;
    background: transparent;
    padding: 0;
    cursor: pointer;
    transition: color var(--duration-quick) var(--ease-premium);
  }
  .trail-row:hover:not(:disabled) {
    color: var(--solus-text-primary);
  }
  .trail-row:disabled {
    cursor: default;
  }
  :global(.trail-check) {
    flex-shrink: 0;
    color: color-mix(in oklch, var(--solus-art-3) 62%, var(--foreground));
  }

  .question-ask {
    font-size: 1rem;
    font-weight: 600;
    letter-spacing: -0.01em;
  }

  .context-toggle {
    margin-top: 0.125rem;
    border: none;
    background: transparent;
    padding: 0;
    cursor: pointer;
    font-weight: 500;
    color: var(--solus-text-primary);
    text-decoration: underline;
    text-decoration-color: color-mix(in oklch, var(--foreground) 22%, transparent);
    text-underline-offset: 0.1875rem;
  }
  .context-toggle:hover {
    text-decoration-color: currentColor;
  }
  .context-toggle:focus-visible {
    outline: 0.125rem solid var(--solus-tx-focus-ring);
    outline-offset: 0.125rem;
    border-radius: 0.125rem;
  }

  .option-list {
    overflow: hidden;
    border: 0.0625rem solid color-mix(in oklch, var(--foreground) 11%, transparent);
    border-radius: 0.625rem;
    background: var(--solus-tx-card-bg);
  }
  .option-row {
    border: none;
    background: transparent;
    cursor: pointer;
    transition: background var(--duration-quick) var(--ease-premium);
  }
  .option-row + .option-row,
  .answer-row.is-in-list {
    border-top: 0.0625rem solid color-mix(in oklch, var(--foreground) 8%, transparent);
  }
  .option-row:hover:not(:disabled) {
    background: color-mix(in oklch, var(--foreground) 2.5%, transparent);
  }
  .option-row.is-selected {
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
  }
  .option-row:focus-visible {
    outline: 0.125rem solid var(--solus-tx-focus-ring);
    outline-offset: -0.125rem;
  }
  .option-row:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
  @media (pointer: coarse) {
    .option-row {
      min-height: 3rem;
    }
  }

  .option-note {
    margin-left: 0.375rem;
    font-weight: 400;
    color: var(--muted-foreground);
  }

  .option-label {
    color: var(--solus-text-primary);
  }

  .option-mark {
    position: relative;
    display: inline-flex;
    width: 1.125rem;
    height: 1.125rem;
    margin-top: 0.0625rem;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    border-radius: 9999px;
    background: var(--solus-tx-card-bg);
    box-shadow: inset 0 0 0 0.09375rem color-mix(in oklch, var(--foreground) 28%, transparent);
    color: var(--background);
    transition:
      background var(--duration-quick) var(--ease-premium),
      box-shadow var(--duration-quick) var(--ease-premium);
  }
  .option-row:hover:not(:disabled) .option-mark:not(.is-on) {
    box-shadow: inset 0 0 0 0.09375rem color-mix(in oklch, var(--foreground) 45%, transparent);
  }
  .option-mark::after {
    content: "";
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: 9999px;
    background: var(--background);
    transform: scale(0);
    transition: transform var(--duration-quick) var(--ease-premium);
  }
  .option-mark.is-on {
    background: var(--foreground);
    box-shadow: inset 0 0 0 0.09375rem var(--foreground);
  }
  .option-mark.is-on::after {
    transform: scale(1);
  }
  .option-mark.is-check {
    border-radius: 0.3125rem;
  }
  .option-mark.is-check::after {
    content: none;
  }
  .option-mark.is-check :global(svg) {
    opacity: 0;
    transition: opacity var(--duration-quick) var(--ease-premium);
  }
  .option-mark.is-check.is-on :global(svg) {
    opacity: 1;
  }

  .option-code {
    padding: 0.0625rem 0.25rem;
    border-radius: 0.25rem;
    background: color-mix(in oklch, var(--foreground) 7%, transparent);
    font-family: var(--solus-code-font-family);
    font-size: 1em;
  }

  .answer-row {
    border-radius: 0.625rem;
    background: color-mix(in oklch, var(--foreground) 2.5%, transparent);
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 10%, transparent);
    transition: box-shadow var(--duration-quick) var(--ease-premium);
  }
  .answer-row:focus-within {
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 32%, transparent);
  }
  .answer-row.is-in-list {
    border-radius: 0;
    box-shadow: none;
  }
  .answer-row.is-in-list:focus-within {
    background: color-mix(in oklch, var(--foreground) 4%, transparent);
  }
  .answer-mark {
    display: inline-flex;
    width: 1.125rem;
    height: 1.25rem;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    color: var(--muted-foreground);
    transition: color var(--duration-quick) var(--ease-premium);
  }
  .answer-row:focus-within .answer-mark {
    color: var(--solus-text-secondary);
  }

  .option-index {
    display: inline-flex;
    width: 1.25rem;
    height: 1.25rem;
    align-items: center;
    justify-content: center;
    border-radius: 0.3125rem;
    background: color-mix(in oklch, var(--foreground) 5%, transparent);
    box-shadow: inset 0 0 0 0.0625rem color-mix(in oklch, var(--foreground) 10%, transparent);
    font-size: 0.71875rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--solus-text-secondary);
  }
  .option-row.is-selected .option-index {
    background: var(--foreground);
    box-shadow: none;
    color: var(--background);
  }
</style>
