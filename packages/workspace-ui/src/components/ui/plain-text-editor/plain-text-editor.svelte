<script lang="ts">
  import { untrack } from "svelte";
  import type { VoicePartial } from "@solus/contracts/voice-stream";
  import {
    Compartment,
    Prec,
    type Extension,
  } from "@codemirror/state";
  import { draftState, saveDraftHistory } from "./lib/draft-history";
  import { history } from "@codemirror/commands";
  import {
    HighlightStyle,
    LanguageSupport,
    syntaxHighlighting,
  } from "@codemirror/language";
  import { markdownLanguage, pasteURLAsLink } from "@codemirror/lang-markdown";
  import { tags } from "@lezer/highlight";
  import {
    EditorView,
    drawSelection,
    keymap,
    placeholder as placeholderExtension,
  } from "@codemirror/view";
  import type {
    PlanReference,
    SessionReference,
    WorkReference,
  } from "@solus/contracts/types";
  import type { ReferenceToken } from "../../editor/reference-tokens";
  import {
    createReferenceDecorations,
    extractTrackedReferences,
    insertReferenceAtCursor,
    replaceTriggerAtCursor,
    type ReferenceDecorationCallbacks,
    type ReferenceDecorationConfig,
  } from "./lib/reference-decorations";
  import EditorVoiceControl from "../../input/EditorVoiceControl.svelte";
  import { dictationInsertion } from "../../input/lib/dictation-text";
  import {
    composerBaseKeymap,
    markdownComposerKeymap,
  } from "./lib/markdown-keymap";
  import { ghostCompletion, showGhost } from "./lib/ghost-completion";
  import { setVoicePreview, showVoicePreview, voiceInsertionVisible, voicePreview } from "./lib/voice-preview";
  import { needsInputSettle } from "./lib/input-settle";
  import { runtime } from "../../../contexts/app/runtime.svelte";
  import {
    carriesSessionDrag,
    readSessionDrag,
    sessionDropInsertion,
  } from "../../../lib/session-drag";

  import { richTextInput } from "./lib/rich-text-input";
  import type { ComposerPaste } from "../../input/lib/composer-clipboard";

  interface Props extends ReferenceDecorationCallbacks {
    value: string;
    historyKey?: string;
    onValueChange: (value: string) => void;
    onInput?: () => void;
    onEmptyChange?: (empty: boolean) => void;
    onKeyDown?: (event: KeyboardEvent) => void;
    onPaste?: (event: ClipboardEvent) => void;
    onComposerPaste?: (event: ClipboardEvent, paste: ComposerPaste) => void;
    onDrop?: (event: DragEvent) => void;
    onFocus?: () => void;
    onBlur?: () => void;
    placeholder?: string;
    ariaLabel?: string;
    hidePlaceholderOnFocus?: boolean;
    disabled?: boolean;
    voicePartial?: VoicePartial | null;
    mic?: boolean;
    dictation?: boolean;
    micPlacement?: "inside" | "beside";
    maxHeight?: number;
    enterInsertsNewline?: boolean;
    referenceChips?: boolean;
    referenceKinds?: ReadonlySet<ReferenceToken["kind"]>;
    slashCommands?: string[];
    class?: string;
    style?: string;
  }

  let {
    value,
    historyKey,
    onValueChange,
    onInput,
    onEmptyChange,
    onKeyDown,
    onPaste,
    onComposerPaste,
    onDrop,
    onFocus,
    onBlur,
    onPlanRefClick,
    onWorkRefClick,
    onPrRefClick,
    onFileRefClick,
    onLinkRefClick,
    placeholder = "",
    ariaLabel,
    hidePlaceholderOnFocus = false,
    disabled = false,
    voicePartial = null,
    mic = false,
    dictation,
    micPlacement = "inside",
    maxHeight = 140,
    enterInsertsNewline = false,
    referenceChips = false,
    referenceKinds,
    slashCommands = [],
    class: klass = "",
    style = "",
  }: Props = $props();

  const dictationOn = $derived(dictation ?? mic);
  const acceptsSessionDrops = $derived(
    referenceChips && !disabled && (!referenceKinds || referenceKinds.has("session")),
  );
  let isSessionDropTarget = $state(false);
  let sessionDropArea: HTMLElement | null = $state(null);

  let wrapper: HTMLDivElement | null = $state(null);
  let editorHost: HTMLDivElement | null = $state(null);
  let view: EditorView | null = $state.raw(null);
  let loadedKey: string | undefined;
  let lastLocalValue: string | null = null;
  let isApplyingValue = false;
  let isFocused = $state(false);
  const editableCompartment = new Compartment();
  const placeholderCompartment = new Compartment();
  const attributesCompartment = new Compartment();
  const keymapCompartment = new Compartment();
  const referenceCompartment = new Compartment();

  const referenceConfig = $derived<ReferenceDecorationConfig>({
    slashCommands,
    kinds: referenceKinds,
    onPlanRefClick,
    onWorkRefClick,
    onPrRefClick,
    onFileRefClick,
    onLinkRefClick,
  });
  const references = createReferenceDecorations(() => referenceConfig);

  const composerHighlightStyle = HighlightStyle.define([
    { tag: tags.emphasis, fontStyle: "italic" },
    { tag: tags.strong, fontWeight: "500" },
    { tag: tags.strikethrough, textDecoration: "line-through" },
  ]);

  const editorTheme = EditorView.theme({
    "&": {
      width: "100%",
      color: "var(--solus-text-primary)",
      backgroundColor: "transparent",
      fontFamily: "inherit",
      fontSize:
        "var(--plain-editor-font-size, var(--text-body))",
      fontWeight: "var(--solus-font-weight-body, 400)",
      "--plain-editor-selection":
        "color-mix(in srgb, rgb(from Highlight r g b / 1) 60%, var(--background))",
    },
    "&.cm-focused": { outline: "none" },
    ".cm-cursor": {
      borderLeftColor: "var(--solus-text-primary)",
      marginLeft: "0",
    },
    ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
      backgroundColor: "var(--plain-editor-selection)",
    },
    ".cm-scroller": {
      maxHeight: "var(--plain-editor-max-height, 8.75rem)",
      overflowX: "hidden",
      overflowY: "auto",
      fontFamily: "inherit",
      lineHeight: "var(--plain-editor-line-height, normal)",
      scrollbarWidth: "auto",
    },
    ".cm-scroller::-webkit-scrollbar-track": {
      background: "transparent",
      margin: "0.625rem 0",
    },
    ".cm-content": {
      minHeight: "var(--plain-editor-min-height, 1.25rem)",
      padding: "var(--plain-editor-padding, 0.9375rem 0 0.9375rem 0.25rem)",
      paddingRight: untrack(() => (mic && micPlacement === "inside"))
        ? "4.25rem"
        : null,
      wordBreak: "break-word",
      whiteSpace: "pre-wrap",
    },
    ".cm-line": { padding: "0" },
    ".cm-placeholder": { color: "var(--solus-placeholder)", display: "inline" },
  });

  function dragOverSessions(event: DragEvent) {
    if (!acceptsSessionDrops || !carriesSessionDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer!.dropEffect = "copy";
    isSessionDropTarget = true;
  }

  function dragLeaveSessions(event: DragEvent) {
    if (event.relatedTarget instanceof Node && sessionDropArea?.contains(event.relatedTarget)) return;
    isSessionDropTarget = false;
  }

  function listenForSessionDrops(element: HTMLElement) {
    const area = element.closest<HTMLElement>("[data-session-drop-area]") ?? element;
    const drop = (event: DragEvent) => void dropSessions(event);
    sessionDropArea = area;
    area.addEventListener("dragover", dragOverSessions);
    area.addEventListener("dragleave", dragLeaveSessions);
    area.addEventListener("drop", drop);
    return () => {
      area.removeEventListener("dragover", dragOverSessions);
      area.removeEventListener("dragleave", dragLeaveSessions);
      area.removeEventListener("drop", drop);
      sessionDropArea = null;
    };
  }

  function dropSessions(event: DragEvent): boolean {
    isSessionDropTarget = false;
    if (event.defaultPrevented || !view || !acceptsSessionDrops) return false;
    const insertion = sessionDropInsertion(
      view.state.doc.toString(),
      view.state.selection.main.head,
      readSessionDrag(event.dataTransfer),
    );
    if (!insertion) return false;
    view.dispatch({
      changes: { from: insertion.from, insert: insertion.insert },
      selection: { anchor: insertion.from + insertion.insert.length },
      scrollIntoView: true,
    });
    view.focus();
    event.preventDefault();
    return true;
  }

  function isCompositionEvent(event: KeyboardEvent): boolean {
    return event.isComposing || event.keyCode === 229;
  }

  function setFocused(focused: boolean) {
    queueMicrotask(() => {
      isFocused = focused;
    });
    if (!view || !hidePlaceholderOnFocus) return;
    view.dispatch({
      effects: placeholderCompartment.reconfigure(
        placeholderExtension(focused ? "" : placeholder),
      ),
    });
  }

  function editorExtensions(): Extension[] {
    return [
      history(),
      drawSelection({ drawRangeCursor: false }),
      EditorView.lineWrapping,
      new LanguageSupport(markdownLanguage, pasteURLAsLink),
      syntaxHighlighting(composerHighlightStyle),
      editorTheme,
      editableCompartment.of(EditorView.editable.of(!disabled)),
      placeholderCompartment.of(
        placeholderExtension(
          hidePlaceholderOnFocus && isFocused ? "" : placeholder,
        ),
      ),
      keymapCompartment.of([
        Prec.highest(
          keymap.of(
            markdownComposerKeymap(
              enterInsertsNewline,
              () => referenceConfig,
            ),
          ),
        ),
        keymap.of(composerBaseKeymap),
      ]),
      referenceCompartment.of(referenceChips ? references.extension : []),
      ghostCompletion,
      voicePreview,
      attributesCompartment.of(
        EditorView.contentAttributes.of({
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": ariaLabel || placeholder || "Message input",
          autocorrect: "off",
          autocapitalize: "off",
          autocomplete: "off",
          spellcheck: "false",
        }),
      ),
      Prec.highest(richTextInput(
        () => !!onComposerPaste,
        () => referenceChips ? referenceConfig : undefined,
        (event, paste) => onComposerPaste?.(event, paste),
        (event) => {
          if (!dropSessions(event)) onDrop?.(event);
        },
      )),
      Prec.highest(
        EditorView.domEventHandlers({
          keydown(event) {
            if (isCompositionEvent(event)) return false;
            onKeyDown?.(event);
            return event.defaultPrevented;
          },
          paste(event) {
            onPaste?.(event);
            return event.defaultPrevented;
          },
          focus() {
            setFocused(true);
            queueMicrotask(() => onFocus?.());
            return false;
          },
          blur() {
            setFocused(false);
            queueMicrotask(() => onBlur?.());
            return false;
          },
        }),
      ),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return;
        const nextValue = update.state.doc.toString();
        if (isApplyingValue) return;
        lastLocalValue = nextValue;
        untrack(() => {
          onInput?.();
          onEmptyChange?.(nextValue.length === 0);
          onValueChange(nextValue);
        });
      }),
    ];
  }

  $effect(() => {
    const host = editorHost;
    if (!host) return;
    return untrack(() => {
      const initialValue = value;
      loadedKey = historyKey;
      const editorView = new EditorView({
        parent: host,
        state: draftState(loadedKey, initialValue, editorExtensions()),
      });
      view = editorView;
      onEmptyChange?.(initialValue.length === 0);
      return () => {
        saveDraftHistory(loadedKey, editorView.state);
        editorView.destroy();
        if (view === editorView) view = null;
      };
    });
  });

  $effect(() => {
    const externalValue = value;
    if (!view) return;
    if (loadedKey !== historyKey) {
      saveDraftHistory(loadedKey, view.state);
      loadedKey = historyKey;
      lastLocalValue = null;
      view.setState(draftState(loadedKey, externalValue, untrack(editorExtensions)));
      untrack(() => onEmptyChange?.(externalValue.length === 0));
      return;
    }
    if (externalValue === lastLocalValue) {
      lastLocalValue = null;
      return;
    }
    const currentValue = view.state.doc.toString();
    if (currentValue !== externalValue && loadedKey) {
      view.setState(draftState(undefined, externalValue, untrack(editorExtensions)));
      untrack(() => onEmptyChange?.(externalValue.length === 0));
    } else if (currentValue !== externalValue) {
      isApplyingValue = true;
      try {
        view.dispatch({
          changes: { from: 0, to: currentValue.length, insert: externalValue },
          selection: { anchor: externalValue.length },
        });
      } finally {
        isApplyingValue = false;
      }
      untrack(() => onEmptyChange?.(externalValue.length === 0));
    }
    lastLocalValue = null;
  });

  $effect(() => {
    if (view) showVoicePreview(view, voicePartial);
  });

  $effect(() => {
    if (!view) return;
    view.dispatch({
      effects: editableCompartment.reconfigure(
        EditorView.editable.of(!disabled),
      ),
    });
  });

  $effect(() => {
    if (!view) return;
    const shownPlaceholder =
      hidePlaceholderOnFocus && isFocused ? "" : placeholder;
    view.dispatch({
      effects: [
        placeholderCompartment.reconfigure(
          placeholderExtension(shownPlaceholder),
        ),
        attributesCompartment.reconfigure(
          EditorView.contentAttributes.of({
            role: "textbox",
            "aria-multiline": "true",
            "aria-label": ariaLabel || placeholder || "Message input",
            autocorrect: "off",
            autocapitalize: "off",
            autocomplete: "off",
            spellcheck: "false",
          }),
        ),
      ],
    });
  });

  $effect(() => {
    if (!view) return;
    view.dispatch({
      effects: keymapCompartment.reconfigure([
        Prec.highest(
          keymap.of(
            markdownComposerKeymap(
              enterInsertsNewline,
              () => referenceConfig,
            ),
          ),
        ),
        keymap.of(composerBaseKeymap),
      ]),
    });
  });

  $effect(() => {
    void referenceConfig;
    if (!view) return;
    view.dispatch({
      effects: referenceCompartment.reconfigure(
        referenceChips ? references.extension : [],
      ),
    });
    if (referenceChips) references.refresh(view);
  });

  function editorValue(): string {
    return view?.state.doc.toString() ?? value;
  }

  export function focus() {
    if (!view) return;
    if (view.hasFocus && view.state.selection.main.head === view.state.doc.length) return;
    view.focus();
    const end = view.state.doc.length;
    view.dispatch({ selection: { anchor: end }, scrollIntoView: true });
  }

  export function focusAtSelection() {
    view?.focus();
  }

  function endComposition(): boolean {
    if (!view) return false;
    const settle = needsInputSettle({
      hasFocus: view.hasFocus,
      composing: view.composing,
      isTouchDevice: runtime.isTouchDevice,
    });
    if (settle) view.contentDOM.blur();
    return settle;
  }

  export function setValueAndCursor(
    text: string,
    autoFocus = true,
    _ensureTrailingParagraph = false,
  ) {
    if (!view) return;
    const shouldRestoreFocus = endComposition();
    const current = view.state.doc.toString();
    lastLocalValue = null;
    isApplyingValue = true;
    try {
      if (loadedKey && (current !== text || !text)) {
        view.setState(draftState(undefined, text, editorExtensions()));
      } else if (current === text) {
        view.dispatch({
          selection: { anchor: text.length },
          scrollIntoView: autoFocus,
        });
      } else {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: text },
          selection: { anchor: text.length },
          scrollIntoView: autoFocus,
        });
      }
    } finally {
      isApplyingValue = false;
    }
    onEmptyChange?.(text.length === 0);
    if (autoFocus || shouldRestoreFocus) view.focus();
  }

  export function clearEditor() {
    setValueAndCursor("", false);
    lastLocalValue = "";
    untrack(() => onValueChange(""));
  }

  export function insertTextAtSelection(text: string) {
    if (!view) return;
    const selection = view.state.selection.main;
    view.dispatch({
      changes: { from: selection.from, to: selection.to, insert: text },
      selection: { anchor: selection.from + text.length },
      scrollIntoView: true,
    });
    view.focus();
  }

  export function insertTranscript(transcript: string, appendTo?: string): boolean {
    if (!view) return false;
    const documentText = view.state.doc.toString();
    if (appendTo !== undefined && documentText !== appendTo) return false;
    const selection = view.state.selection.main;
    const from = appendTo?.length ?? selection.from;
    const to = appendTo?.length ?? selection.to;
    const insertion = dictationInsertion(transcript, documentText.slice(0, from), documentText.slice(to));
    if (!insertion) return false;
    const follow = appendTo === undefined || selection.from === documentText.length;
    view.dispatch({
      changes: { from, to, insert: insertion },
      selection: follow ? { anchor: from + insertion.length } : view.state.selection,
      effects: setVoicePreview.of(null),
      scrollIntoView: follow && voiceInsertionVisible(view),
    });
    if (appendTo === undefined) view.focus();
    return true;
  }

  export function removeFirstText(text: string) {
    if (!view || !text) return;
    const start = view.state.doc.toString().indexOf(text);
    if (start < 0) return;
    view.dispatch({ changes: { from: start, to: start + text.length } });
  }

  export function isCaretAtStart(): boolean {
    return view?.state.selection.main.head === 0;
  }

  export function setGhostCompletion(text: string) {
    if (view) showGhost(view, text);
  }

  export function isCaretOnFirstLine(): boolean {
    return !!view && view.state.selection.main.head <= view.state.doc.line(1).to;
  }

  export function isCaretAtLineEnd(): boolean {
    if (!view) return true;
    const head = view.state.selection.main.head;
    return head === view.state.doc.lineAt(head).to;
  }

  export function textBeforeCursor(): string {
    if (!view) return "";
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    return view.state.doc.sliceString(line.from, head);
  }

  export function getCursorRect(): DOMRect | null {
    if (!view) return wrapper?.getBoundingClientRect() ?? null;
    const wrapperRect = wrapper?.getBoundingClientRect() ?? null;
    const cursor = view.coordsAtPos(view.state.selection.main.head);
    if (!wrapperRect || !cursor) return wrapperRect;
    return new DOMRect(
      wrapperRect.left,
      cursor.top,
      wrapperRect.width,
      cursor.bottom - cursor.top,
    );
  }

  export function captureInsertion() {
    if (!view || !view.state.selection.main.empty) return null;
    const { doc, selection } = view.state;
    return {
      length: doc.length,
      isCurrent: () => !!view?.hasFocus && view.state.doc === doc && view.state.selection.eq(selection),
    };
  }

  export function replaceTrigger(
    pattern: RegExp,
    replacement: string,
  ): boolean {
    if (!view) return false;
    const result = replaceTriggerAtCursor(view, pattern, replacement);
    if (result.changed && replacement.startsWith("@"))
      references.revealFileBeforeCursor(view);
    return result.changed;
  }

  export function insertReference(
    token: ReferenceToken,
    pattern: RegExp,
  ): boolean {
    return view ? insertReferenceAtCursor(view, token, pattern) : false;
  }

  export function unwrapFileReferenceBeforeCursor(): boolean {
    return view ? references.revealFileBeforeCursor(view) : false;
  }

  export function extractReferences(): {
    planRefs: PlanReference[];
    workRefs: WorkReference[];
    sessionRefs: SessionReference[];
  } {
    return extractTrackedReferences(editorValue());
  }
</script>

<div
  bind:this={wrapper}
  data-testid="message-input"
  {@attach listenForSessionDrops}
  data-session-drop-target={isSessionDropTarget ? "" : undefined}
  class="relative w-full min-w-0 {mic && micPlacement === 'beside' ? 'flex items-center gap-1' : ''} {isSessionDropTarget && sessionDropArea === wrapper ? 'rounded-lg bg-primary/5 outline-1 outline-dashed outline-primary/50' : ''} {klass}"
  style="--plain-editor-max-height:{maxHeight}px; {style}"
  role="presentation"
>
  <div bind:this={editorHost} class="min-w-0 flex-1"></div>
  {#if dictationOn}
    <div
      class={micPlacement === "beside"
        ? "flex shrink-0 items-center"
        : "absolute top-1 right-0 z-10"}
    >
      <EditorVoiceControl
        onTranscript={insertTranscript}
        focused={isFocused}
        {disabled}
        showMic={mic}
      />
    </div>
  {/if}
</div>
