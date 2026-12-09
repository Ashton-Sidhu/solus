<script lang="ts">
  import { onDestroy, untrack, type Snippet } from "svelte";
  import type { PlanReference, WorkReference } from "@solus/contracts/types";
  import type { PromptComposerSubmit } from "./index";
  import {
    ArrowUp as ArrowUpIcon,
    MessageCircle as ChatCircleTextIcon,
    ChevronDown as CaretDownIcon,
  } from "@lucide/svelte";
  import PromptEditor from "../PromptEditor.svelte";
  import SessionChip from "../../pickers/SessionChip.svelte";
  import { modelOptionsFor, type PickerSelection } from "../../pickers/lib/picker-selection";
  import { getWorkspaceContext } from "../../../contexts/workspace/workspace.context.svelte";
  import { getStatusBarContext } from "../../../contexts/app/status-bar.context.svelte";
  import { getAgentContext } from "../../../contexts/app/agent.context.svelte";
  import { hosts } from "../../../contexts/hosts/hosts.svelte";
  import { dictation } from "../../../lib/dictation.svelte";
  import { useKeybinding } from "../../../lib/keybindings/use-keybinding.svelte";
  import { comboHint } from "../../../lib/keybindings/manifest";
  import { formatComboText } from "../../../lib/keybindings/match";
  import RecordingControls from "../../input/RecordingControls.svelte";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { uuid } from "@solus/contracts/uuid";

  interface Props {
    value: string;
    placeholder?: string;
    workingDirectory?: string;
    tabId?: string;
    showPicker?: boolean;
    onSubmit?: (payload: PromptComposerSubmit) => void | Promise<void>;
    canSubmitWhenEmpty?: boolean;
    submitting?: boolean;
    disabled?: boolean;
    menuPlacement?: "up" | "down";
    collapsible?: boolean;
    collapsed?: boolean;
    onKeyDown?: (e: KeyboardEvent) => void;
    afterPicker?: Snippet;
    trailing?: Snippet;
  }

  let {
    value = $bindable(),
    placeholder = "",
    workingDirectory,
    tabId,
    showPicker = true,
    onSubmit,
    canSubmitWhenEmpty = false,
    submitting = false,
    disabled = false,
    menuPlacement = "up",
    collapsible = true,
    collapsed = $bindable(false),
    onKeyDown,
    afterPicker,
    trailing,
  }: Props = $props();

  const session = getWorkspaceContext();
  const statusBar = getStatusBarContext();
  const agentContext = getAgentContext();
  const voiceHost = $derived(hosts.transcription);

  const seed = untrack(() => statusBar.ctxFor(tabId ?? session.activeTabId));
  let selection = $state<PickerSelection>({
    provider: seed.activeAgent,
    modelId: seed.model || null,
    reasoningEffort: seed.reasoningEffort,
    fastMode: seed.fastMode,
  });
  let seededFor = untrack(() => tabId ?? session.activeTabId);
  $effect(() => {
    const target = tabId ?? session.activeTabId;
    if (target === seededFor) return;
    seededFor = target;
    const ctx = untrack(() => statusBar.ctxFor(target));
    selection.provider = ctx.activeAgent;
    selection.modelId = ctx.model || null;
    selection.reasoningEffort = ctx.reasoningEffort;
    selection.fastMode = ctx.fastMode;
  });

  const sess = $derived(session.sessionFor(tabId ?? session.activeTabId));
  const pluginCommands = $derived(sess?.pluginCommands ?? session.pluginCommands);
  const pickerVisible = $derived(
    showPicker && modelOptionsFor(selection.provider, agentContext.metadata).length > 0,
  );

  let editorEl: ReturnType<typeof PromptEditor> | null = $state(null);
  let editorEmpty = $state(true);
  let planRefs = $state<PlanReference[]>([]);
  let workRefs = $state<WorkReference[]>([]);
  let focused = $state(false);

  const hasContent = $derived(!editorEmpty || canSubmitWhenEmpty);

  const voiceOwnerId = `prompt-composer:${untrack(uuid)}`;
  const ownsVoice = $derived(dictation.messageOwner === voiceOwnerId);
  const voiceState = $derived(
    ownsVoice && dictation.mode === "message" ? dictation.state : "idle",
  );
  const canSend = $derived(hasContent && !submitting && !disabled && voiceState === "idle");
  const voiceReady = $derived(voiceHost?.voiceReady ?? false);
  const hasPartialTranscript = $derived(
    voiceState !== "idle" && !!(dictation.partialTranscript.stable || dictation.partialTranscript.tentative),
  );

  function insertTranscript(transcript: string) {
    editorEl?.insertTranscript(transcript);
  }
  function claimVoice() {
    dictation.claimMessageConsumer(voiceOwnerId, insertTranscript, () => false);
  }
  function toggleVoice() {
    if (!voiceReady || disabled) return;
    dictation.toggleConversationalFor(voiceOwnerId, insertTranscript, () => false);
  }
  onDestroy(() => dictation.releaseMessageConsumer(voiceOwnerId));

  useKeybinding("voice.toggle-recorder", toggleVoice, {
    enabled: () =>
      ownsVoice &&
      focused &&
      voiceReady &&
      !disabled &&
      dictation.focusedTarget === null,
  });

  function handleSubmit() {
    if (!canSend || !onSubmit) return;
    void onSubmit(payload());
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey && onSubmit) {
      e.preventDefault();
      handleSubmit();
      return;
    }
    onKeyDown?.(e);
  }

  function handleCardFocusOut(event: FocusEvent & { currentTarget: HTMLDivElement }) {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    if (next === null && !event.currentTarget.ownerDocument.hasFocus()) return;
    focused = false;
  }


  export function focus() {
    editorEl?.focus();
  }
  export function clear() {
    editorEl?.clearEditor();
    value = "";
    planRefs = [];
    workRefs = [];
  }
  export function payload(): PromptComposerSubmit {
    return {
      text: value.trim(),
      provider: selection.provider,
      modelId: selection.modelId,
      reasoningEffort: selection.reasoningEffort,
      fastMode: selection.fastMode,
      planRefs: [...planRefs],
      workRefs: [...workRefs],
    };
  }
</script>

{#if collapsed}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props: tooltipProps })}
        <button {...tooltipProps}
    type="button"
    onclick={() => (collapsed = false)}
    aria-label="Expand composer"
    aria-expanded="false"
    class="pointer-events-auto flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-(--solus-container-border) bg-(--solus-input-pill-bg) font-secondary text-(--solus-text-secondary) transition-[color,transform] duration-150 hover:text-(--solus-text-primary) active:scale-[0.96]"
  >
    <ChatCircleTextIcon size={14} weight="bold" />
  </button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content value={"Expand"} />
  </TooltipUI.Root>
{/if}

<div
  data-session-drop-area
  class="@container/composer flex flex-col rounded-2xl bg-(--solus-input-pill-bg) px-3 pb-3 transition-[box-shadow] duration-[180ms] has-[[data-session-drop-target]]:outline-1 has-[[data-session-drop-target]]:outline-dashed has-[[data-session-drop-target]]:outline-primary/50 {focused
    ? 'shadow-[shadow:0_0_0_0.0625rem_color-mix(in_oklch,var(--solus-accent)_34%,transparent),0_0_0_0.25rem_color-mix(in_oklch,var(--solus-accent)_9%,transparent)]'
    : 'shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border)]'}"
  style:display={collapsed ? "none" : null}
  onfocusin={() => (focused = true)}
  onfocusout={handleCardFocusOut}
>
  <div class="px-1.5">
    <PromptEditor
      bind:this={editorEl}
      {value}
      onValueChange={(v) => (value = v)}
      onEmptyChange={(empty) => (editorEmpty = empty)}
      {pluginCommands}
      provider={selection.provider}
      {tabId}
      {workingDirectory}
      onRefsChange={(p, w) => {
        planRefs = p;
        workRefs = w;
      }}
      onKeyDown={handleKeyDown}
      onFocus={() => {
        claimVoice();
      }}
      placeholder={hasPartialTranscript ? "" : voiceState === "recording" ? "Listening..." : placeholder}
      disabled={disabled || voiceState !== "idle"}
      voicePartial={hasPartialTranscript ? dictation.partialTranscript : null}
      enterInsertsNewline
      {menuPlacement}
      maxHeight={260}
      class="[--plain-editor-font-size:var(--solus-prompt-font-size)] [font-family:var(--solus-prompt-font-family)] [--plain-editor-padding:1.25rem_0_1.25rem_0]"
    />
  </div>
  <div class="flex items-center gap-2 w-full text-workspace-chrome [&_button]:text-[length:inherit]">
    {#if collapsible}
      <TooltipUI.Root>
        <TooltipUI.Trigger>
          {#snippet child({ props: tooltipProps })}
            <button {...tooltipProps}
        type="button"
        onclick={() => (collapsed = true)}
        aria-label="Collapse composer"
        aria-expanded="true"
        class="flex size-[1.875rem] shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--solus-text-tertiary) transition-[background-color,color] duration-150 hover:bg-(--solus-surface-hover) hover:text-(--solus-text-primary)"
      >
        <CaretDownIcon size={14} weight="bold" />
      </button>
          {/snippet}
        </TooltipUI.Trigger>
        <TooltipUI.Content value={"Collapse"} />
      </TooltipUI.Root>
    {/if}
    {#if pickerVisible}
      <SessionChip
        bind:selection
        menuSide={menuPlacement === "down" ? "bottom" : "top"}
        onReturnFocus={() => editorEl?.focus()}
      />
    {/if}
    {@render afterPicker?.()}
    <div class="ml-auto flex shrink-0 items-center gap-1">
      <RecordingControls
        variant="bar"
        state={voiceState}
        rmsRef={dictation.rmsRef}
        showMic={voiceHost?.transcribes === true}
        disabled={!voiceReady || disabled}
        progressPct={voiceReady ? null : voiceHost?.voiceProgressPct ?? null}
        idleTooltip={voiceReady ? `Voice input (${comboHint("voice.toggle-recorder")})` : "Voice model is preparing"}
        onCancel={() => dictation.cancel()}
        onConfirm={() => dictation.stop()}
        onToggle={toggleVoice}
      />

      {@render trailing?.()}

      {#if onSubmit}
        <TooltipUI.Root>
          <TooltipUI.Trigger>
            {#snippet child({ props: tooltipProps })}
              <button {...tooltipProps}
          type="button"
          onclick={handleSubmit}
          disabled={!canSend}
          aria-label="Send"
          class="flex size-[1.875rem] shrink-0 items-center justify-center rounded-lg transition-[background-color,box-shadow,transform] duration-150 enabled:active:scale-[0.96] {canSend
            ? 'bg-(--solus-accent) text-(--solus-text-on-accent) shadow-[0_0.25rem_0.75rem_-0.375rem_var(--solus-send-glow)] hover:shadow-[0_0.3125rem_0.875rem_-0.375rem_var(--solus-send-glow)]'
            : 'cursor-default bg-(--solus-surface-active) text-(--solus-text-tertiary)'}"
        >
          <ArrowUpIcon size={14} weight="bold" />
        </button>
            {/snippet}
          </TooltipUI.Trigger>
          <TooltipUI.Content value={canSend ? `Send · ${formatComboText({ mod: true, code: "Enter" })}` : null} />
        </TooltipUI.Root>
      {/if}
    </div>
  </div>
</div>
