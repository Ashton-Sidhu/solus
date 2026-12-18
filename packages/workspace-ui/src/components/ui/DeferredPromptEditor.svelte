<script module lang="ts">
  import type PromptEditorComponent from "./PromptEditor.svelte";

  let LoadedEditor = $state<typeof PromptEditorComponent | null>(null);
  import("./PromptEditor.svelte").then(
    (module) => (LoadedEditor = module.default),
    (error: Error) => console.error("prompt_editor_load_failed", error),
  );
</script>

<script lang="ts">
  import type { ComponentProps } from "svelte";
  import { untrack } from "svelte";
  import { afterPaint } from "../../lib/after-paint";
  import { dictationInsertion } from "../input/lib/dictation-text";
  import { isPasteAsTextChord, readComposerPaste } from "../input/lib/composer-clipboard";

  let { defer = false, holdMount = false, ...props }: ComponentProps<typeof PromptEditorComponent> & { defer?: boolean; holdMount?: boolean } = $props();

  let editor = $state<PromptEditorComponent | null>(null);
  let standIn = $state<HTMLTextAreaElement | null>(null);
  let editorReady = $state(untrack(() => !defer));
  let isFocusRequested = false;
  let standInHadFocus = false;
  let pasteAsText = false;
  let droppedText: Pick<DataTransfer, "getData"> | null = null;

  $effect(() => {
    if (editorReady || holdMount) return;
    let cancelled = false;
    void afterPaint().then(() => {
      if (!cancelled) editorReady = true;
    });
    return () => { cancelled = true; };
  });

  function pasteIntoStandIn(event: ClipboardEvent) {
    const literal = pasteAsText;
    pasteAsText = false;
    const field = standIn;
    if (!field || !props.onPaste || !event.clipboardData) return;
    const { selectionStart, selectionEnd } = field;
    const paste = readComposerPaste(
      event.clipboardData, field.value, selectionStart, selectionEnd, literal, {},
    );
    const original = field.value;
    props.onPaste(event, { ...paste, replaceSelection(text) {
      if (field !== standIn || field.value !== original || field.readOnly || field.disabled) return false;
      const insert = dictationInsertion(text, original.slice(0, selectionStart), original.slice(selectionEnd));
      field.setRangeText(insert, selectionStart, selectionEnd, "end");
      publishStandIn(field);
      return true;
    } });
    if (event.defaultPrevented || !paste.restored) return;
    event.preventDefault();
    field.setRangeText(paste.text, selectionStart, selectionEnd, "end");
    publishStandIn(field);
  }

  function publishStandIn(field: HTMLTextAreaElement) {
    props.onValueChange(field.value);
    props.onEmptyChange?.(field.value.length === 0);
  }

  function readStandInInput(event: Event & { currentTarget: HTMLTextAreaElement }) {
    const field = event.currentTarget;
    const data = droppedText;
    droppedText = null;
    if (data && event instanceof InputEvent && event.inputType === "insertFromDrop") {
      const plain = data.getData("text/plain").replace(/\r\n?/g, "\n");
      const end = field.selectionEnd;
      const from = end - plain.length;
      if (from >= 0 && field.value.slice(from, end) === plain) {
        const beforeDrop = field.value.slice(0, from) + field.value.slice(end);
        const paste = readComposerPaste(data, beforeDrop, from, from, false, {});
        if (paste.restored) field.setRangeText(paste.text, from, end, "end");
      }
    }
    publishStandIn(field);
  }

  $effect.pre(() => {
    if (LoadedEditor && editorReady && standIn && standIn.ownerDocument.activeElement === standIn) standInHadFocus = true;
  });

  $effect(() => {
    if (!editor) return;
    if (isFocusRequested || standInHadFocus) editor.focus();
    isFocusRequested = false;
    standInHadFocus = false;
  });

  export function clearCompletions() {
    editor?.clearCompletions();
  }
  export function focus(at: "end" | "selection" = "end") {
    if (editor) editor.focus(at);
    else if (standIn) standIn.focus();
    else isFocusRequested = true;
  }
  export function setValueAndCursor(text: string, autoFocus = true, ensureTrailingParagraph = false) {
    if (editor) editor.setValueAndCursor(text, autoFocus, ensureTrailingParagraph);
    else if (autoFocus) focus();
  }
  export function clearEditor() {
    editor?.clearEditor();
  }
  export function insertText(text: string) {
    if (editor) editor.insertText(text);
    else props.onValueChange(`${props.value}${text}`);
  }
  export function insertTranscript(transcript: string, expectedText?: string) {
    if (editor) return editor.insertTranscript(transcript, expectedText);
    const field = standIn;
    if (!field || (expectedText !== undefined && field.value !== expectedText)) return false;
    const { selectionStart, selectionEnd } = field;
    const insertion = dictationInsertion(transcript, field.value.slice(0, selectionStart), field.value.slice(selectionEnd));
    field.setRangeText(insertion, selectionStart, selectionEnd, "end");
    publishStandIn(field);
    return true;
  }
  export function isCaretAtStart(): boolean {
    if (editor) return editor.isCaretAtStart();
    return !standIn || (standIn.selectionStart === 0 && standIn.selectionEnd === 0);
  }
</script>

{#if LoadedEditor && editorReady}
  <LoadedEditor bind:this={editor} {...props} />
{:else}
  <textarea
    bind:this={standIn}
    value={props.value}
    rows="1"
    placeholder={props.placeholder}
    aria-label={props.ariaLabel || props.placeholder || "Message input"}
    readonly={props.readOnly}
    disabled={props.disabled}
    spellcheck="false"
    autocomplete="off"
    oninput={readStandInInput}
    onkeydown={(event) => {
      pasteAsText = isPasteAsTextChord(event);
      props.onKeyDown?.(event);
    }}
    onpaste={pasteIntoStandIn}
    ondrop={(event) => {
      droppedText = null;
      const data = event.dataTransfer;
      if (!props.onPaste || event.defaultPrevented || !data || data.files.length) return;
      const plain = data.getData("text/plain");
      const html = data.getData("text/html");
      if (plain && html) {
        droppedText = { getData: (type) => type === "text/html" ? html : plain };
      }
    }}
    onfocus={() => props.onFocus?.()}
    onblur={() => {
      pasteAsText = false;
      droppedText = null;
      props.onBlur?.();
    }}
    style:max-height="{props.maxHeight ?? 140}px"
    class="block min-h-(--plain-editor-min-height,1.25rem) w-full resize-none overflow-y-auto border-0 bg-transparent [padding:var(--plain-editor-padding,0.9375rem_0_0.9375rem_0.25rem)] font-[inherit] text-(length:--plain-editor-font-size,var(--text-body)) leading-(--plain-editor-line-height,normal) text-(--solus-text-primary) outline-none [field-sizing:content] placeholder:text-(--solus-placeholder) {!props.value ? 'overflow-x-hidden whitespace-nowrap' : ''} {props.class ?? ''}"
  ></textarea>
{/if}
