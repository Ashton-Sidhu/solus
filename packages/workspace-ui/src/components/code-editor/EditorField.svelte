<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { Dialog } from "bits-ui";
  import type { CompletionSource } from "@codemirror/autocomplete";
  import {
    Check as CheckIcon,
    CircleAlert as ProblemIcon,
    Lock as LockIcon,
    Maximize2 as ExpandIcon,
    TriangleAlert as WarningIcon,
    X as XIcon,
  } from "@lucide/svelte";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { Button } from "../ui/button";
  import CopyButton from "../ui/CopyButton.svelte";
  import PlainTextEditor from "../ui/plain-text-editor/plain-text-editor.svelte";
  import CodeEditor from "./CodeEditor.svelte";
  import type { CodeProblem } from "./lib/code-marks";
  import {
    lengthStatus,
    shownFieldStatus,
    type EditorFieldLanguage,
    type EditorFieldStatus,
  } from "./lib/editor-field";

  interface Props {
    label: string;
    value: string;
    onChange?: (value: string) => void;
    language: EditorFieldLanguage;
    placeholder?: string;
    readOnlyReason?: string;
    maxLength?: number;
    status?: EditorFieldStatus | null;
    problems?: readonly CodeProblem[];
    complete?: CompletionSource;
    autofocus?: boolean;
    onSubmit?: () => void;
    onCancel?: () => void;
    showsLabel?: boolean;
    hasUnsavedText?: boolean;
    notice?: string | null;
    actions?: Snippet;
    testId?: string;
  }

  let {
    label,
    value,
    onChange,
    language,
    placeholder = "",
    readOnlyReason = "Read-only",
    maxLength,
    status = null,
    problems = [],
    complete,
    autofocus = false,
    onSubmit,
    onCancel,
    showsLabel = false,
    hasUnsavedText = false,
    notice = null,
    actions,
    testId,
  }: Props = $props();

  const isReadOnly = $derived(!onChange);
  const shownStatus = $derived(shownFieldStatus(status, lengthStatus(value.length, maxLength)));

  let isActive = $state(false);
  let isPointerDown = false;
  let expanded = $state(false);
  let inlineEditor = $state<{ focus(): void } | null>(null);
  let dialogEditor = $state<{ focus(): void } | null>(null);

  const showsBar = $derived(isReadOnly || isActive || hasUnsavedText || !!shownStatus || !!notice);

  export function focus(): void {
    inlineEditor?.focus();
  }

  export function collapse(): void {
    expanded = false;
  }

  onMount(() => {
    if (autofocus && language === "markdown") inlineEditor?.focus();
  });

  function leave(event: FocusEvent & { currentTarget: HTMLElement }) {
    const field = event.currentTarget;
    if (event.relatedTarget instanceof Node && field.contains(event.relatedTarget)) return;
    if (!isPointerDown) {
      isActive = false;
      return;
    }
    window.addEventListener("click", () => { isActive = field.contains(document.activeElement); }, { once: true });
  }

  function submitKey(event: KeyboardEvent) {
    if (!onSubmit || event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    event.stopPropagation();
    onSubmit();
  }

  function cancelKey(event: KeyboardEvent) {
    if (!onCancel || event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    onCancel();
  }

  useScope("modal-dialog", { exclusive: true, pre: true, active: () => expanded });
</script>

<svelte:window
  onpointerdowncapture={() => (isPointerDown = true)}
  onpointerupcapture={() => (isPointerDown = false)}
  onpointercancelcapture={() => (isPointerDown = false)}
/>

{#snippet expandButton()}
  <Button
    variant="ghost"
    size="sm"
    aria-label="Expand {label}"
    class="text-muted-foreground pointer-coarse:min-h-11"
    onpointerdown={(event) => event.preventDefault()}
    onclick={() => (expanded = true)}
  >
    <ExpandIcon aria-hidden="true" />
    Expand
  </Button>
{/snippet}

{#snippet fieldNote()}
  <div class="flex min-w-0 flex-1 items-center gap-1.5 text-[13px] leading-[1.45] text-(--solus-text-secondary)">
    {#if shownStatus}
      <span
        role={shownStatus.tone === "problem" ? "alert" : "status"}
        class={["flex min-w-0 items-start gap-1.5 tabular-nums", shownStatus.tone === "problem" ? "text-destructive" : "text-(--warning)"]}
      >
        {#if shownStatus.tone === "problem"}
          <ProblemIcon size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
        {:else}
          <WarningIcon size={14} class="mt-0.5 shrink-0" aria-hidden="true" />
        {/if}
        <span class="min-w-0 text-pretty wrap-anywhere">{shownStatus.text}</span>
      </span>
    {:else if isReadOnly}
      <LockIcon size={13} class="shrink-0" aria-hidden="true" />
      <span class="min-w-0 text-pretty">{readOnlyReason}</span>
    {:else if notice}
      <span role="status" class="flex items-center gap-1.5"><CheckIcon size={14} class="shrink-0" aria-hidden="true" />{notice}</span>
    {/if}
  </div>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  role="group"
  aria-label={label}
  data-testid={testId}
  class="flex min-w-0 flex-col gap-2"
  onfocusin={() => (isActive = true)}
  onfocusout={leave}
  onkeydowncapture={submitKey}
  onkeydown={cancelKey}
>
  {#if showsLabel}
    <div class="flex min-h-7 items-center justify-between gap-3">
      <span class="text-[13px] font-medium text-foreground">{label}</span>
      {@render expandButton()}
    </div>
  {/if}

  <div
    class={[
      "min-w-0 overflow-hidden rounded-lg border transition-[border-color,box-shadow]",
      isReadOnly
        ? "border-(--solus-tool-border) bg-(--wash-1)"
        : "bg-(--solus-form-input-bg) focus-within:shadow-[0_0_0_0.125rem_color-mix(in_srgb,var(--solus-accent)_30%,transparent)]",
      !isReadOnly && (shownStatus?.tone === "problem" ? "border-destructive" : "border-input focus-within:border-(--solus-accent)"),
    ]}
  >
    {#if language === "markdown"}
      <PlainTextEditor
        bind:this={inlineEditor}
        {value}
        onValueChange={(next) => onChange?.(next)}
        disabled={isReadOnly}
        ariaLabel={label}
        enterInsertsNewline
        hidePlaceholderOnFocus
        maxHeight={264}
        dictation={!isReadOnly}
        {placeholder}
        class="px-3 [--plain-editor-font-size:var(--text-workspace-chrome)] [--plain-editor-line-height:1.5] [--plain-editor-padding:0.625rem_0] [&_.cm-content]:![min-height:4rem] [&_.cm-content]:![font-weight:400] [&_.cm-placeholder]:text-workspace-chrome"
      />
    {:else}
      <CodeEditor
        bind:this={inlineEditor}
        {value}
        {onChange}
        readOnly={isReadOnly}
        {autofocus}
        {language}
        size="field"
        ariaLabel={label}
        {placeholder}
        {complete}
        {problems}
      />
    {/if}
  </div>

  {#if showsBar && !showsLabel}
    <div class="flex min-h-7 flex-wrap items-center justify-end gap-2">
      {@render fieldNote()}
      {@render expandButton()}
      {@render actions?.()}
    </div>
  {:else if showsLabel && shownStatus}
    {@render fieldNote()}
  {/if}
</div>

<Dialog.Root bind:open={expanded}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop" />
    <Dialog.Content
      class="text-workspace-chrome fixed top-1/2 left-1/2 z-[10001] flex h-[min(48rem,calc(100dvh-2rem))] w-[min(56rem,calc(100vw-2rem))] -translate-1/2 flex-col overflow-hidden rounded-2xl border border-(--solus-tool-border) bg-(--solus-container-bg) shadow-(--solus-popover-shadow)"
      onkeydowncapture={submitKey}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        dialogEditor?.focus();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        inlineEditor?.focus();
      }}
    >
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-(--solus-tool-border) px-4 py-2.5">
        <Dialog.Title class="min-w-0 truncate font-medium text-(--solus-text-primary)">{label}</Dialog.Title>
        <div class="flex items-center gap-1">
        <CopyButton text={value} iconOnly title="Copy {label}" refocusInput={false} />
        <Dialog.Close>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="icon-sm" class="text-muted-foreground pointer-coarse:tap-area" aria-label="Close {label}"><XIcon size={16} /></Button>
          {/snippet}
        </Dialog.Close>
        </div>
      </div>
      {#if language === "markdown"}
        <div class="min-h-0 flex-1 overflow-hidden px-5">
          <PlainTextEditor
            bind:this={dialogEditor}
            {value}
            onValueChange={(next) => onChange?.(next)}
            disabled={isReadOnly}
            ariaLabel={label}
            enterInsertsNewline
            dictation={!isReadOnly}
            micPlacement="beside"
            {placeholder}
            class="h-full [--plain-editor-line-height:1.6] [--plain-editor-padding:1rem_0] [&>div:first-child]:h-full [&_.cm-content]:![font-weight:400] [&_.cm-editor]:h-full [&_.cm-scroller]:!max-h-none"
          />
        </div>
      {:else}
        <CodeEditor
          bind:this={dialogEditor}
          {value}
          {onChange}
          readOnly={isReadOnly}
          {language}
          ariaLabel={label}
          {placeholder}
          {complete}
          {problems}
          class="min-h-0 flex-1 overflow-hidden [&_.cm-editor]:h-full"
        />
      {/if}
      {#if actions || shownStatus}
        <div class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-(--solus-tool-border) px-4 py-2.5">
          {@render fieldNote()}
          {@render actions?.()}
        </div>
      {/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
