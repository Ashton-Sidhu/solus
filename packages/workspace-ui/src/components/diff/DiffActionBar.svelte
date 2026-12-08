<script lang="ts">
  import { GitFork as GitForkIcon, MessagesSquare as ChatsIcon } from "@lucide/svelte";
  import { PromptComposer, type PromptComposerSubmit } from "../ui/prompt-composer";
  import { getWorkspaceContext, getStatusBarContext } from "../../contexts";
  import { setDiffGeneralComment } from "../../lib/diff-comments";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import type { DiffComment, GitCheckout } from "@solus/contracts/types";
  import { checkoutGit, checkoutPlace } from "../../contexts/workspace/run-location";
  import { formatComboText } from "../../lib/keybindings/match";

  interface Props {
    tabId?: string;
    filePath?: string | null;
    diffText?: string;
    branchContext?: string;
    onSubmitted?: () => void;
    beforeSend?: () => void;
    pendingInlineDraft?: boolean;
    feedbackToNewSession?: boolean;
    feedbackSessionTarget?: {
      workingDirectory: string;
      gitContext: GitCheckout | null;
      serverId?: string;
    };
  }

  let {
    tabId,
    filePath = null,
    diffText = "",
    branchContext,
    onSubmitted,
    beforeSend,
    pendingInlineDraft = false,
    feedbackToNewSession = false,
    feedbackSessionTarget,
  }: Props = $props();

  const session = getWorkspaceContext();
  const statusBar = getStatusBarContext();
  const targetTabId = $derived(tabId ?? session.activeTabId);
  const tab = $derived(session.tabs[targetTabId]);
  const sess = $derived(session.sessionFor(targetTabId));
  const diffComments = $derived<DiffComment[]>(sess?.diffComments ?? []);
  const generalComment = $derived(sess?.diffGeneralComment ?? "");

  let submitting = $state(false);
  let composerRef: ReturnType<typeof PromptComposer> | null = $state(null);
  let useWorktree = $state(false);
  let collapsed = $state(true);
  let startNewSession = $state(false);
  const toNewSession = $derived(feedbackToNewSession || startNewSession);

  const showWorktree = $derived(
    toNewSession && !!checkoutGit(sess?.run) && !checkoutGit(sess?.run)?.worktreePath,
  );

  const inlineCount = $derived(
    diffComments.length + (pendingInlineDraft ? 1 : 0),
  );
  let previousInlineCount = 0;
  $effect(() => {
    const count = inlineCount;
    if (count > previousInlineCount) collapsed = false;
    previousInlineCount = count;
  });
  const placeholder = $derived.by(() => {
    const n = diffComments.length;
    if (n > 0 && generalComment.trim().length === 0) {
      return `Send ${n} comment${n === 1 ? "" : "s"} — add an optional note…`;
    }
    return toNewSession ? "Send to a new session…" : "Reply to the agent…";
  });

  function changedConfig(payload: PromptComposerSubmit) {
    const current = statusBar.ctxFor(targetTabId);
    const providerChanged = payload.provider !== current.activeAgent;
    const modelChanged = payload.modelId !== (current.model || null);
    const effortChanged = payload.reasoningEffort !== current.reasoningEffort;
    const fastModeChanged = payload.fastMode !== current.fastMode;
    return { providerChanged, changed: modelChanged || effortChanged || fastModeChanged };
  }

  function applyRefs(payload: PromptComposerSubmit) {
    if (!tab) return;
    const prompt = session.inputFor(tab.id);
    prompt.planRefs = [...payload.planRefs];
    prompt.workRefs = [...payload.workRefs];
  }

  function handleSend(payload: PromptComposerSubmit) {
    if (submitting) return;
    beforeSend?.();
    submitting = true;
    if (changedConfig(payload).changed) {
      session.updateModelConfig(
        {
          modelId: payload.modelId,
          reasoningEffort: payload.reasoningEffort,
          fastMode: payload.fastMode,
        },
        targetTabId,
      );
    }
    applyRefs(payload);
    const sent = session.submitDiffFeedback(payload.text, targetTabId);
    submitting = false;
    if (sent) {
      composerRef?.clear();
      onSubmitted?.();
    }
  }

  async function handleSendToNewSession(payload: PromptComposerSubmit) {
    if (submitting) return;
    beforeSend?.();
    submitting = true;
    const { providerChanged, changed } = changedConfig(payload);
    applyRefs(payload);
    const sent = await session.submitDiffFeedbackToNewSession({
      generalComment: payload.text,
      filePath,
      diffText,
      branchContext,
      provider: providerChanged ? payload.provider : undefined,
      modelConfig: changed || providerChanged
        ? { modelId: payload.modelId, reasoningEffort: payload.reasoningEffort, fastMode: payload.fastMode }
        : undefined,
      useWorktree: useWorktree || undefined,
      sourceTabId: targetTabId,
      sessionTarget: feedbackSessionTarget,
    });
    submitting = false;
    if (sent) {
      composerRef?.clear();
      onSubmitted?.();
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.shiftKey) {
      e.preventDefault();
      const payload = composerRef?.payload();
      if (payload) void handleSendToNewSession(payload);
    }
  }
</script>

<div
  class={collapsed
    ? "absolute right-4 bottom-2.5 z-20"
    : "shrink-0 px-4 pt-2.5 pb-2.5"}
  style:background={collapsed ? "transparent" : "var(--solus-container-bg)"}
>
  <PromptComposer
    bind:this={composerRef}
    bind:value={() => generalComment, (v) => setDiffGeneralComment(sess, v)}
    bind:collapsed
    tabId={targetTabId}
    workingDirectory={checkoutPlace(sess?.run)?.path}
    canSubmitWhenEmpty={inlineCount > 0}
    onKeyDown={handleKeyDown}
    onSubmit={toNewSession ? handleSendToNewSession : handleSend}
    {submitting}
    {placeholder}
  >
    {#snippet afterPicker()}
      {#if !feedbackToNewSession}
        <TooltipUI.Root>
          <TooltipUI.Trigger>
            {#snippet child({ props: tooltipProps })}
              <button {...tooltipProps}
                type="button"
                onclick={() => {
                  startNewSession = !startNewSession;
                  composerRef?.focus();
                }}
                class="flex size-[1.875rem] shrink-0 cursor-pointer items-center justify-center rounded-lg transition-[background-color,color,scale] duration-150 active:scale-[0.96] {startNewSession
                  ? 'bg-(--solus-surface-hover) text-(--solus-text-primary)'
                  : 'text-(--solus-text-tertiary) hover:bg-(--solus-surface-hover) hover:text-(--solus-text-secondary)'}"
                data-testid="diff-action-new-session"
                aria-label="Send this feedback to a new session"
                aria-pressed={startNewSession}
              >
                <ChatsIcon size={14} />
              </button>
            {/snippet}
          </TooltipUI.Trigger>
          <TooltipUI.Content
            value={startNewSession
              ? "New session on — click to reply in this session"
              : `New session off — click to send to a new session (${formatComboText({ mod: true, shift: true, code: "Enter" })})`}
          />
        </TooltipUI.Root>
      {/if}
      {#if showWorktree}
        <TooltipUI.Root>
          <TooltipUI.Trigger>
            {#snippet child({ props: tooltipProps })}
              <button {...tooltipProps}
                type="button"
                onclick={() => {
                  useWorktree = !useWorktree;
                  composerRef?.focus();
                }}
                class="flex size-[1.875rem] shrink-0 cursor-pointer items-center justify-center rounded-lg transition-[background-color,color,scale] duration-150 active:scale-[0.96] {useWorktree
                  ? 'bg-(--solus-surface-hover) text-(--solus-text-primary)'
                  : 'text-(--solus-text-tertiary) hover:bg-(--solus-surface-hover) hover:text-(--solus-text-secondary)'}"
                data-testid="composer-worktree"
                aria-label="Run the new session in an isolated worktree"
                aria-pressed={useWorktree}
              >
                <GitForkIcon size={14} />
              </button>
            {/snippet}
          </TooltipUI.Trigger>
          <TooltipUI.Content
            value={useWorktree
              ? "Worktree on — click to run in the current checkout"
              : "Worktree off — click to run in an isolated worktree"}
          />
        </TooltipUI.Root>
      {/if}
    {/snippet}
  </PromptComposer>
</div>
