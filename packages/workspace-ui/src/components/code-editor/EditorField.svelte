<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { Dialog } from "bits-ui";
  import type { CompletionSource } from "@codemirror/autocomplete";
  import {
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
    headerStatus,
    languageLabel,
    lengthStatus,
    wordsLabel,
    type EditorFieldLanguage,
    type EditorFieldStatus,
  } from "./lib/editor-field";

  /**
   * The framed editor of a form: code, such as Custom CSS or a setup script,
   * in the shared code editor, and Markdown prose, such as instructions or a
   * lens prompt, in the plain text editor. A header names the language and
   * holds the status, the cursor or the word count, Copy, and Expand, which
   * opens the same text in a large dialog. `onBlur` runs once when focus
   * leaves the field or the dialog closes, never when it moves between them.
   * Without `onChange`, the field is read-only.
   */
  interface Props {
    /** Names the field for assistive technology and titles the dialog. */
    label: string;
    value: string;
    onChange?: (value: string) => void;
    language: EditorFieldLanguage;
    /** A name for the text, beside the language: `theme.css`. */
    fileName?: string;
    /** One line: in code, a placeholder sits on line 1, and more lines would show beside one line number. */
    placeholder?: string;
    /** Why a read-only field is read-only, beside the lock. */
    readOnlyReason?: string;
    maxLength?: number;
    /** What the owner reads in the text: "2 problems", "Loads files". */
    status?: EditorFieldStatus | null;
    /** Problems at their place in the code; code only. */
    problems?: readonly CodeProblem[];
    /** Completion for the code; code only. */
    complete?: CompletionSource;
    autofocus?: boolean;
    onBlur?: () => void;
    /** ⌘↵. */
    onSubmit?: () => void;
    /** Esc, when nothing in the editor takes it first. */
    onCancel?: () => void;
    /** Takes the place of the language: the name of a saved lens. */
    heading?: Snippet;
    /** The owner's verbs, before Copy and Expand: move, delete. */
    actions?: Snippet;
    testId?: string;
  }

  let {
    label,
    value,
    onChange,
    language,
    fileName,
    placeholder = "",
    readOnlyReason = "Read-only",
    maxLength,
    status = null,
    problems = [],
    complete,
    autofocus = false,
    onBlur,
    onSubmit,
    onCancel,
    heading,
    actions,
    testId,
  }: Props = $props();

  const isReadOnly = $derived(!onChange);
  const isProse = $derived(language === "markdown");
  const shownStatus = $derived(headerStatus(status, lengthStatus(value.length, maxLength)));
  const words = $derived(isProse ? wordsLabel(value) : null);

  let isFocused = $state(false);
  let cursor = $state<{ line: number; column: number } | null>(null);
  let expanded = $state(false);
  let inlineEditor = $state<{ focus(): void } | null>(null);
  let dialogEditor = $state<{ focus(): void } | null>(null);

  export function focus(): void {
    inlineEditor?.focus();
  }

  onMount(() => {
    if (autofocus && isProse) inlineEditor?.focus();
  });

  function leave(event: FocusEvent & { currentTarget: HTMLElement }) {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    isFocused = false;
    // Opening the dialog moves focus into it; that is not leaving the field.
    if (!expanded) onBlur?.();
  }

  function setExpanded(next: boolean) {
    expanded = next;
    if (!next) onBlur?.();
  }

  // Before the editor: in code, ⌘↵ would otherwise add a line.
  function submitKey(event: KeyboardEvent) {
    if (!onSubmit || event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    event.stopPropagation();
    onSubmit();
  }

  // After the editor: Esc closes a completion list first.
  function cancelKey(event: KeyboardEvent) {
    if (!onCancel || event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    onCancel();
  }

  // A modal: shortcuts behind it stay quiet while it is open.
  useScope("modal-dialog", { exclusive: true, pre: true, active: () => expanded });
</script>

<!-- The keys belong to the editor inside: ⌘↵ and Esc reach the frame from it. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  role="group"
  data-testid={testId}
  class={[
    "group/editor-field flex min-w-0 flex-col overflow-hidden rounded-lg border transition-[border-color,box-shadow]",
    isReadOnly
      ? "border-(--solus-tool-border) bg-(--wash-1)"
      : "bg-white focus-within:shadow-[0_0_0_0.125rem_color-mix(in_srgb,var(--solus-accent)_30%,transparent)] dark:bg-input/30",
    !isReadOnly && (shownStatus?.tone === "problem" ? "border-destructive" : "border-input focus-within:border-(--solus-accent)"),
  ]}
  onfocusin={() => (isFocused = true)}
  onfocusout={leave}
  onkeydowncapture={submitKey}
  onkeydown={cancelKey}
>
  <div class="flex h-8.5 shrink-0 items-center justify-between gap-3 border-b border-(--solus-tool-border) bg-(--wash-1) pr-1 pl-3 text-chrome-dense text-(--solus-text-tertiary)">
    <div class="flex min-w-0 flex-1 items-center gap-2">
      {#if heading}
        {@render heading()}
      {:else if isProse}
        <span class="shrink-0">{languageLabel(language)}</span>
      {:else}
        <span class="shrink-0 font-mono font-medium tracking-wide text-(--solus-text-secondary) uppercase">{languageLabel(language)}</span>
      {/if}
      {#if fileName}
        <span class="truncate font-mono">{fileName}</span>
      {/if}
      {#if isReadOnly}
        <span class="flex min-w-0 items-center gap-1">
          <LockIcon size={12} class="shrink-0" aria-hidden="true" />
          <span class="truncate">{readOnlyReason}</span>
        </span>
      {/if}
    </div>
    <div class="flex shrink-0 items-center gap-0.5">
      {#if shownStatus}
        <span
          role={shownStatus.tone === "problem" ? "alert" : "status"}
          class={["flex items-center gap-1.5 pr-1.5 font-medium tabular-nums", shownStatus.tone === "problem" ? "text-destructive" : "text-(--warning)"]}
        >
          {#if shownStatus.tone === "problem"}
            <ProblemIcon size={14} aria-hidden="true" />
          {:else}
            <WarningIcon size={14} aria-hidden="true" />
          {/if}
          {shownStatus.text}
        </span>
      {:else if cursor && isFocused && !isProse}
        <span class="pr-1.5 font-mono tabular-nums">Ln {cursor.line}, Col {cursor.column}</span>
      {:else if words}
        <span class="pr-1.5 tabular-nums">{words}</span>
      {/if}
      {#if actions}
        {@render actions()}
        <span class="mx-1 h-4 w-px bg-(--solus-tool-border)" aria-hidden="true"></span>
      {/if}
      <CopyButton text={value} iconOnly title="Copy {label}" refocusInput={false} />
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Expand {label}"
        title="Expand"
        class="text-(--solus-text-tertiary) pointer-coarse:tap-area"
        onpointerdown={(event) => event.preventDefault()}
        onclick={() => setExpanded(true)}
      >
        <ExpandIcon size={14} />
      </Button>
    </div>
  </div>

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
      class="px-4 [--plain-editor-font-size:var(--text-workspace-chrome)] [--plain-editor-line-height:1.5] [--plain-editor-padding:0.625rem_0] [&_.cm-content]:![min-height:4.5rem] [&_.cm-content]:![font-weight:400] [&_.cm-placeholder]:text-workspace-chrome"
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
      onCursor={(line, column) => (cursor = { line, column })}
    />
  {/if}
</div>

<Dialog.Root open={expanded} onOpenChange={setExpanded}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop" />
    <Dialog.Content
      class="text-workspace-chrome fixed top-1/2 left-1/2 z-[10001] flex h-[min(48rem,calc(100dvh-2rem))] w-[min(56rem,calc(100vw-2rem))] -translate-1/2 flex-col overflow-hidden rounded-2xl border border-(--solus-tool-border) bg-(--solus-container-bg) shadow-(--solus-popover-shadow)"
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        dialogEditor?.focus();
      }}
    >
      <div class="flex shrink-0 items-center justify-between gap-3 border-b border-(--solus-tool-border) px-4 py-2.5">
        <Dialog.Title class="min-w-0 truncate font-medium text-(--solus-text-primary)">{label}</Dialog.Title>
        <Dialog.Close>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="icon-sm" class="text-muted-foreground pointer-coarse:tap-area" aria-label="Close {label}"><XIcon size={16} /></Button>
          {/snippet}
        </Dialog.Close>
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
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
