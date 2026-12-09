import { untrack } from "svelte";
import { getWorkspaceContext, runtime } from "../../../contexts";
import type { Prompt } from "@solus/contracts/types";
import type PromptEditor from "../../ui/PromptEditor.svelte";
import { localApi } from "@solus/client-core/local-api";
import { FOCUS_INPUT_EVENT, requestInputFocus } from "../../../lib/inputFocus";
import { afterPaint } from "../../../lib/after-paint";
import { quotedReplyDraft } from "@solus/client-core/quoted-reply";
import { checkoutPlace } from "../../../contexts/workspace/run-location";
import { onReferenceSessionsRequest } from "../../../lib/session-drag";
import { citationSelection } from "../../conversation/lib/citation-selection";
import { isEditableTarget } from "../../../lib/keybindings/dispatcher.svelte";
import { IS_WEB } from "../../../lib/keybindings/match";
import { useKeybinding } from "../../../lib/keybindings/use-keybinding.svelte";
import { getOwnerWindow } from "../../../lib/owner-window";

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
  const ownerWindow = getOwnerWindow();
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

  let focusScheduled = false;
  let focusFrame = 0;
  let focusGeneration = 0;
  function cancelScheduledFocus() {
    focusGeneration++;
    if (focusFrame) cancelAnimationFrame(focusFrame);
    focusFrame = 0;
    focusScheduled = false;
  }
  function scheduleFocus(waitForPaint: boolean) {
    if (focusScheduled && !waitForPaint) return;
    cancelScheduledFocus();
    focusScheduled = true;
    const generation = focusGeneration;
    const apply = () => {
      if (generation !== focusGeneration) return;
      focusFrame = 0;
      focusScheduled = false;
      if (options.active() && !session.ui.unifiedPickerOpen && !options.isReadOnly() && !runtime.shouldSuppressFocus) {
        options.editor()?.focus();
      }
    };
    if (waitForPaint) void afterPaint().then(apply);
    else focusFrame = requestAnimationFrame(apply);
  }

  let prevFocusable = untrack(() => options.active() && !session.ui.unifiedPickerOpen);
  let wasLoadingHistory = untrack(() => !!options.session()?.loadingHistory);
  let prevTabId = untrack(() => options.tabId());
  let hasMountedPaint = false;
  $effect(() => {
    let cancelled = false;
    void afterPaint().then(() => {
      if (!cancelled) hasMountedPaint = true;
    });
    return () => { cancelled = true; };
  });
  function isTextInputFocused(): boolean {
    const focused = ownerWindow.document.activeElement instanceof HTMLElement ? ownerWindow.document.activeElement : null;
    if (!focused || focused === ownerWindow.document.body) return false;
    return focused.tagName === "INPUT" || focused.tagName === "TEXTAREA" || focused.isContentEditable;
  }

  $effect(() => {
    if (!options.isPrimary()) return;
    const currentSession = options.session();
    const currentTabId = options.tabId();
    const tabChanged = currentTabId !== prevTabId;
    prevTabId = currentTabId;
    const loadingHistory = !!currentSession?.loadingHistory;
    const finishedLoading = wasLoadingHistory && !loadingHistory;
    wasLoadingHistory = loadingHistory;
    void checkoutPlace(currentSession?.run)?.path;
    void currentSession?.readOnlyReason;
    const isFocusable = options.active() && !session.ui.unifiedPickerOpen;
    const justBecameFocusable = isFocusable && !prevFocusable;
    prevFocusable = isFocusable;

    if (!isFocusable || options.isReadOnly() || runtime.shouldSuppressFocus || loadingHistory) return;
    if (!untrack(() => options.isFocusedPaneComposer())) return;

    if (justBecameFocusable || finishedLoading || tabChanged || !hasMountedPaint) {
      scheduleFocus(true);
      return;
    }
    if (!isTextInputFocused()) scheduleFocus(false);
  });

  function insertQuote(text: string) {
    const quoted = quotedReplyDraft(text);
    if (!quoted) return;
    const existing = options.prompt().text;
    const next = existing.trim() ? `${existing}\n\n${quoted}` : quoted;
    options.prompt().text = next;
    options.editor()?.setValueAndCursor(next, true, true);
    requestInputFocus({ tabId: options.tabId() });
  }

  function selectedCitation() {
    if (!options.active() || options.isReadOnly() || isEditableTarget(ownerWindow.document.activeElement)) return null;
    const selection = citationSelection(ownerWindow.getSelection(), IS_WEB);
    return selection && selection.tabId === options.tabId() ? selection : null;
  }

  useKeybinding("conversation.cite", () => {
    const selection = selectedCitation();
    if (selection) insertQuote(selection.text);
  }, { enabled: () => selectedCitation() !== null });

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
      if (options.session()?.loadingHistory) return;
      scheduleFocus(!hasMountedPaint);
    };
    window.addEventListener(FOCUS_INPUT_EVENT, handleFocusRequest);
    return () => {
      cancelScheduledFocus();
      window.removeEventListener(FOCUS_INPUT_EVENT, handleFocusRequest);
    };
  });

}
