import { untrack } from "svelte";
import { getWorkspaceContext, runtime } from "../../../contexts";
import type { Prompt } from "@solus/contracts/types";
import type PromptEditor from "../../ui/PromptEditor.svelte";
import { localApi } from "@solus/client-core/local-api";
import { FOCUS_INPUT_EVENT, requestInputFocus } from "../../../lib/inputFocus";
import { quotedReplyDraft } from "@solus/client-core/quoted-reply";
import { checkoutPlace } from "../../../contexts/workspace/run-location";
import { onReferenceSessionsRequest } from "../../../lib/session-drag";

interface ComposerFocusOptions {
  active: () => boolean;
  isPrimary: () => boolean;
  isReadOnly: () => boolean;
  ownsVoice: () => boolean;
  voiceState: () => "idle" | "recording" | "transcribing";
  isListening: () => boolean;
  session: () => ReturnType<ReturnType<typeof getWorkspaceContext>["sessionFor"]>;
  editor: () => ReturnType<typeof PromptEditor> | null;
  prompt: () => Prompt;
  tabId: () => string | undefined;
  receivesFocusedInput: () => boolean;
  isFocusedPaneComposer: () => boolean;
  refocusComposer: () => void;
}

export function useComposerFocus(options: ComposerFocusOptions) {
  const session = getWorkspaceContext();
  let previousVoiceStateForFocus = untrack(() => options.voiceState());
  $effect(() => {
    const previousState = previousVoiceStateForFocus;
    const currentState = options.voiceState();
    previousVoiceStateForFocus = currentState;

    if (
      !options.active() ||
      !options.ownsVoice() ||
      previousState === "idle" ||
      currentState !== "idle" ||
      options.isListening()
    )
      return;

    requestAnimationFrame(() => {
      if (options.active() && options.ownsVoice() && options.voiceState() === "idle" && !options.isListening()) {
        options.refocusComposer();
      }
    });
  });

  let prevFocusable = untrack(() => options.active() && !session.ui.unifiedPickerOpen);
  $effect(() => {
    if (!options.isPrimary()) return;
    void checkoutPlace(options.session()?.run)?.path;
    void options.session()?.readOnlyReason;
    const isFocusable = options.active() && !session.ui.unifiedPickerOpen;
    const justBecameFocusable = isFocusable && !prevFocusable;
    prevFocusable = isFocusable;

    if (!isFocusable || options.isReadOnly() || runtime.shouldSuppressFocus) return;
    if (!untrack(() => options.isFocusedPaneComposer())) return;

    if (justBecameFocusable) {
      requestAnimationFrame(() => {
        if (options.active() && !session.ui.unifiedPickerOpen && !options.isReadOnly()) {
          options.editor()?.focus();
        }
      });
      return;
    }

    const focusedElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (
      focusedElement &&
      focusedElement !== document.body &&
      (focusedElement.tagName === "INPUT" ||
        focusedElement.tagName === "TEXTAREA" ||
        focusedElement.isContentEditable)
    ) {
      return;
    }
    options.editor()?.focus();
  });

  function insertQuote(text: string) {
    const quoted = quotedReplyDraft(text);
    if (!quoted) return;
    const existing = options.prompt().text;
    const next = existing.trim() ? `${existing}\n\n${quoted}` : quoted;
    options.prompt().text = next;
    options.editor()?.setValueAndCursor(next, true, true);
    requestInputFocus();
  }

  $effect(() => {
    if (!options.active()) return;
    return localApi.onQuoteSelection((text, sourceTabId) => {
      if (sourceTabId !== options.tabId() || options.isReadOnly()) return;
      insertQuote(text);
    });
  });

  $effect(() => {
    if (!options.active()) return;
    return onReferenceSessionsRequest((references) => {
      if (!options.receivesFocusedInput() || options.isReadOnly()) return false;
      return options.editor()?.insertSessionReferences(references) ?? false;
    });
  });

  $effect(() => {
    if (!options.active() || !options.receivesFocusedInput()) return;
    const p = session.pendingInput;
    if (!p) return;
    if (options.isReadOnly()) {
      session.update({ pendingInput: null });
      return;
    }
    options.prompt().text = p;
    session.update({ pendingInput: null });
    requestInputFocus();
  });

  $effect(() => {
    let isFocusPending = false;
    let focusFrame = 0;
    const handleFocusRequest = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      const requestedTabId = detail?.tabId;
      if (
        requestedTabId === undefined
          ? !options.isFocusedPaneComposer()
          : requestedTabId !== options.tabId()
      )
        return;
      if (!options.active() || session.ui.unifiedPickerOpen || options.isReadOnly()) return;
      if (isFocusPending) return;
      isFocusPending = true;
      focusFrame = requestAnimationFrame(() => {
        isFocusPending = false;
        if (options.active() && !session.ui.unifiedPickerOpen && !options.isReadOnly()) {
          options.editor()?.focus();
        }
      });
    };
    window.addEventListener(FOCUS_INPUT_EVENT, handleFocusRequest);
    return () => {
      if (isFocusPending) cancelAnimationFrame(focusFrame);
      window.removeEventListener(FOCUS_INPUT_EVENT, handleFocusRequest);
    };
  });

}
