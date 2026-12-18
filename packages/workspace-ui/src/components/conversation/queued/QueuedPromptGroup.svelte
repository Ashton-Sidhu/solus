<script lang="ts">
  import { untrack } from "svelte";
  import { ArrowUp as ArrowUpIcon, Clock as ClockIcon, Pencil as PencilIcon, X as XIcon } from "@lucide/svelte";
  import { getWorkspaceContext } from "../../../contexts";
  import { requestInputFocus } from "../../../lib/inputFocus";
  import { sendRateLimitedNow } from "../../../lib/rate-limit-actions";
  import { queuedCaption, queuedEntryModel } from "../lib/queued-prompts";
  import { Button } from "../../ui/button";
  import ProviderMark from "../../ui/ProviderMark.svelte";
  import QueueEntryEditor from './QueueEntryEditor.svelte';
  import { QueueEdit } from './lib/queue-edit.svelte';
  import { QUEUED_EDIT_EXIT_NOTICE, queuedEditExit } from './lib/queued-edit-exit';
  import { toasts } from "../../../lib/toasts";
  import { canEditQueuedPrompt, type SessionQueueMutation } from '@solus/contracts/session-queue';
  import { isSteerableStatus } from '@solus/contracts/types';
  import UserMessageBubble from "../UserMessageBubble.svelte";
  import type { OutboundPrompt } from "@solus/contracts/types";
  import { liveActivityClock } from "../../../lib/shared-clock";
  import { conversationIsVisible } from "../lib/conversation-visibility";
  import { runHost } from "../../../contexts/workspace/run-location";

  interface Props {
    tabId: string;
  }
  let { tabId }: Props = $props();

  const session = getWorkspaceContext();
  let edit = $state<QueueEdit | null>(null);
  let queueError = $state('');
  const sess = $derived(session.sessionFor(tabId));
  const prompts = $derived(sess?.outboundPrompts ?? []);
  const queueSessionId = $derived(sess?.id);
  const queueServerId = $derived(runHost(sess?.run));
  $effect(() => {
    const source = tabId;
    if (!queueSessionId || !queueServerId) return;
    untrack(() => { void session.queue.ensure(source).catch(reportError); });
  });
  const isRateLimited = $derived(sess?.status === "rate_limited");
  const rateLimitType = $derived(
    sess?.rateLimitInfo?.rateLimitType ??
      prompts.find((prompt) => prompt.rateLimitType)?.rateLimitType,
  );
  const resetsAt = $derived(
    sess?.rateLimitInfo?.resetsAt ??
      prompts.find((prompt) => prompt.releaseAt)?.releaseAt,
  );

  let now = $state(Date.now());
  const hasCountdown = $derived(isRateLimited && !!resetsAt);
  const onScreen = conversationIsVisible();
  $effect(() => {
    if (!hasCountdown || !onScreen()) return;
    return liveActivityClock.subscribe((value) => { now = value; });
  });

  const caption = $derived(
    queuedCaption(prompts, { isRateLimited, resetsAt, rateLimitType, now }),
  );
  const lastPrompt = $derived(prompts.at(-1));

  $effect(() => {
    const open = edit;
    if (!open || open.busy || prompts.some((prompt) => prompt.queueId === open.source.queueId)) return;
    untrack(() => {
      edit = null;
      const input = session.inputFor(tabId);
      const exit = queuedEditExit({
        changed: open.changed,
        text: open.text,
        composerDraftEmpty: !input.text.trim() && input.attachments.length === 0,
      });
      if (exit === 'clean') return;
      if (exit === 'kept') {
        input.text = open.text;
        const selection = open.selection;
        if (selection) {
          session.config.switchActiveAgent(selection.provider, tabId);
          session.updateModelConfig(selection.modelConfig, tabId);
        }
      }
      toasts.info(QUEUED_EDIT_EXIT_NOTICE[exit]);
      requestInputFocus({ tabId });
    });
  });

  function reportError(err: Error) { queueError = err.message; }

  async function change(mutation: SessionQueueMutation) {
    queueError = '';
    try { await session.queue.change(tabId, mutation); requestInputFocus({ tabId }); }
    catch (error) { reportError(error instanceof Error ? error : new Error(String(error))); void session.queue.refresh(tabId); }
  }

  async function handleSendNow() {
    await sendRateLimitedNow(
      session.apiFor(tabId),
      session.ctxFor(tabId),
      isRateLimited,
      (err) => session.eventReducer.handleError(sess!.id, err),
    );
    requestInputFocus();
  }

  function beginEdit(prompt: OutboundPrompt) {
    const context = session.ctxFor(tabId);
    const provider = prompt.provider ?? context.session.provider ?? context.settings.activeAgent;
    const modelConfig = prompt.modelConfig ?? {
      modelId: context.statusBar.model || null,
      reasoningEffort: context.statusBar.reasoningEffort,
      contextWindow: context.session.contextWindow,
      fastMode: context.statusBar.fastMode,
    };
    edit = new QueueEdit(session.queue, tabId, { ...prompt }, { provider, modelConfig },
      (agent, modelId) => session.config.modelConfigFor(agent, modelId, sess?.run).contextWindow);
  }

  function handleRemove(prompt: OutboundPrompt) {
    if (prompt.queueId) void change({ kind: 'remove', queueId: prompt.queueId, revision: prompt.revision ?? 0 });
  }

</script>

{#snippet sendNow(send: () => void)}
  <Button variant="ghost" size="xs" onclick={send} class="text-transcript-meta text-(--solus-text-secondary) hover:text-(--solus-text-primary) pointer-coarse:h-11"><ArrowUpIcon size={13} aria-hidden="true" />Send now</Button>
{/snippet}

{#if prompts.length > 0 || sess?.queueHeld}
  <div class="text-transcript-meta flex flex-col pt-[0.8125rem] pb-1.5">
    {#each prompts as prompt (`outbound-${prompt.clientPromptId}`)}
      {@const model = prompt.queueId ? queuedEntryModel(prompt) : null}
      {@const isEditing = !!edit && edit.source.queueId === prompt.queueId}
      {@const entryCaption = prompt.clientPromptId === lastPrompt?.clientPromptId ? caption : null}
      {@const hasActions = !!prompt.queueId && !isEditing}
      {#if edit && isEditing}
        {#key edit}<QueueEntryEditor {tabId} {edit} onClose={() => edit = null} />{/key}
      {:else}
        <UserMessageBubble
          {tabId}
          content={prompt.text}
          attachments={prompt.attachments ??
            prompt.images?.map((img) => ({
              name: "",
              dataUrl: img.dataUrl,
              mimeType: img.mimeType,
              type: "image" as const,
            }))}
          deliveryState={prompt.state}
          author={prompt.author}
          serviceName={prompt.sender?.kind === 'service' ? prompt.sender.name : undefined}
          suggestedBy={prompt.suggestedBy}
        />
      {/if}
      {#if entryCaption || hasActions}
        <div class="flex min-h-6 flex-wrap items-center justify-end gap-x-1.5 text-(--muted-foreground) {entryCaption ? '' : 'mb-2'}">
          {#if model && !isEditing}
            <ProviderMark mark={model.mark} size={11} />
            <span class="truncate">{model.label}</span>
            {#if entryCaption || prompt.held}<span class="opacity-45">·</span>{/if}
          {:else if entryCaption?.detail}
            <ClockIcon size={12} class="shrink-0 opacity-70" aria-hidden="true" />
          {/if}
          {#if entryCaption}
            <span class="font-medium">{entryCaption.label}</span>
            {#if entryCaption.detail}
              <span class="opacity-45">·</span>
              <span>
                {entryCaption.detail}{#if entryCaption.clock}{" "}<span class="text-(--foreground) tabular-nums">{entryCaption.clock}</span>{/if}
              </span>
            {/if}
          {:else if prompt.held}
            <span>Held</span>
          {/if}
          {#if entryCaption?.canSendNow || hasActions}
            <div class="-mr-1.5 flex items-center" role="group" aria-label="Queued prompt actions">
              {#if entryCaption?.canSendNow}
                {@render sendNow(handleSendNow)}
              {:else if hasActions && !prompt.held && sess && isSteerableStatus(sess.status)}
                {@render sendNow(() => change({ kind: 'steer', queueId: prompt.queueId!, revision: prompt.revision ?? 0 }))}
              {/if}
              {#if hasActions}
                {#if canEditQueuedPrompt(prompt)}
                  <Button variant="ghost" size="icon-xs" onclick={() => beginEdit(prompt)} aria-label="Edit queued message" title="Edit" class="text-(--solus-text-tertiary) hover:text-(--solus-text-primary) pointer-coarse:size-11"><PencilIcon size={13} /></Button>
                {/if}
                <Button variant="ghost" size="icon-xs" onclick={() => handleRemove(prompt)} aria-label="Remove queued message" title="Remove" class="text-(--solus-text-tertiary) hover:text-(--destructive) pointer-coarse:size-11"><XIcon size={13} /></Button>
              {/if}
            </div>
          {/if}
        </div>
      {/if}
      {#if prompt.error}<p role="alert" class="mt-1 text-right text-(--destructive)">{prompt.error}</p>{/if}
    {/each}
    {#if queueError}<p role="alert" class="mt-1 text-right text-(--destructive)">{queueError}</p>{/if}
    {#if sess?.queueHeld || prompts.some((prompt) => prompt.held)}
      <button type="button" onclick={() => change({ kind: 'resume' })} class="mt-1.5 cursor-pointer self-end font-medium text-(--foreground) underline decoration-[color-mix(in_oklch,var(--foreground)_28%,transparent)] underline-offset-[0.15625rem] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--solus-accent-border-medium) pointer-coarse:min-h-11">Resume queue</button>
    {/if}
  </div>
{/if}
