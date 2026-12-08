import { untrack } from "svelte";
import { getSettingsContext, runtime } from "../../../contexts";
import { afterPaint } from "../../../lib/after-paint";
import { FOCUS_INPUT_EVENT } from "../../../lib/inputFocus";
import {
  COMPOSER_REFOCUS_GRACE_MS,
  floatingLayerOf,
  keyboardHoldsComposerOpen,
  selectionHoldsComposerOpen,
  shouldCollapseComposer,
} from "./composer-collapse";
import {
  COMPOSER_COLLAPSED_ATTRIBUTE,
  composerSurfaceOf, measureFold, tweenComposerFold,
  type ComposerFoldTween, type FoldGeometry,
} from "./composer-fold";

interface ComposerFoldOptions {
  root: () => HTMLElement | null;
  tabId: () => string | undefined;
  enabled: () => boolean;
  loading?: () => boolean;
  recording: () => boolean;
  claimVoice: () => void;
}

export function useComposerFold(options: ComposerFoldOptions) {
  const theme = getSettingsContext();
  let keyboardHeld = $state(false);
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let outsidePointerInFlight = false;
  let outsidePointerReleaseTimer: ReturnType<typeof setTimeout> | null = null;
  let heldBySelection = $state(false);

  function transcriptEl(): Element | null {
    const tabId = options.tabId();
    return tabId
      ? document.querySelector(
          `[data-conversation-tab-id="${CSS.escape(tabId)}"]`,
        )
      : null;
  }

  function scheduleSettle(delay = 0) {
    cancelSettle();
    settleTimer = setTimeout(settle, delay);
  }

  function cancelSettle() {
    if (settleTimer !== null) clearTimeout(settleTimer);
    settleTimer = null;
  }

  function settle() {
    settleTimer = null;
    if (outsidePointerInFlight || options.recording() || options.loading?.()) return;
    const root = options.root();
    if (!root) return;
    if (
      keyboardHoldsComposerOpen({
        root,
        activeElement: document.activeElement,
        documentHasFocus: document.hasFocus(),
      })
    )
      return;
    if (selectionHoldsComposerOpen(document.getSelection(), transcriptEl())) {
      heldBySelection = true;
      return;
    }
    heldBySelection = false;
    keyboardHeld = false;
  }

  $effect(() => {
    if (!heldBySelection) return;
    const release = () => {
      if (selectionHoldsComposerOpen(document.getSelection(), transcriptEl())) return;
      heldBySelection = false;
      scheduleSettle();
    };
    document.addEventListener("selectionchange", release);
    return () => document.removeEventListener("selectionchange", release);
  });

  $effect(() => {
    if (!keyboardHeld) return;
    const handleFocusChange = (event: FocusEvent) => {
      const isMenuClosing = event.type === "focusout" &&
        event.target instanceof Node && floatingLayerOf(event.target) !== null;
      scheduleSettle(isMenuClosing ? COMPOSER_REFOCUS_GRACE_MS : 0);
    };
    const releaseOutsidePointer = () => {
      if (!outsidePointerInFlight) return;
      outsidePointerInFlight = false;
      if (outsidePointerReleaseTimer !== null) clearTimeout(outsidePointerReleaseTimer);
      outsidePointerReleaseTimer = null;
      scheduleSettle();
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (options.root()?.contains(target) || floatingLayerOf(target)) return;
      outsidePointerInFlight = true;
      if (outsidePointerReleaseTimer !== null) clearTimeout(outsidePointerReleaseTimer);
      outsidePointerReleaseTimer = setTimeout(releaseOutsidePointer, 1500);
    };
    const handleFocusRequest = () => scheduleSettle(COMPOSER_REFOCUS_GRACE_MS);
    document.addEventListener("focusin", handleFocusChange, true);
    document.addEventListener("focusout", handleFocusChange, true);
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("pointerup", releaseOutsidePointer, true);
    document.addEventListener("pointercancel", releaseOutsidePointer, true);
    window.addEventListener(FOCUS_INPUT_EVENT, handleFocusRequest);
    return () => {
      window.removeEventListener(FOCUS_INPUT_EVENT, handleFocusRequest);
      document.removeEventListener("focusin", handleFocusChange, true);
      document.removeEventListener("focusout", handleFocusChange, true);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("pointerup", releaseOutsidePointer, true);
      document.removeEventListener("pointercancel", releaseOutsidePointer, true);
      cancelSettle();
      if (outsidePointerReleaseTimer !== null) clearTimeout(outsidePointerReleaseTimer);
      outsidePointerReleaseTimer = null;
      outsidePointerInFlight = false;
    };
  });

  let wasRecording = untrack(() => options.recording());
  $effect(() => {
    const recording = options.recording();
    const stopped = wasRecording && !recording;
    wasRecording = recording;
    untrack(() => {
      if (recording) keyboardHeld = true;
      if (stopped) scheduleSettle(COMPOSER_REFOCUS_GRACE_MS);
    });
  });

  function handleComposerFocusIn() {
    cancelSettle();
    keyboardHeld = true;
    options.claimVoice();
  }

  function handleComposerFocusOut(event: FocusEvent) {
    const root = options.root();
    if (root && event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) return;
    scheduleSettle();
  }

  const isCollapsed = $derived(
    shouldCollapseComposer({
      enabled:
        options.enabled() &&
        theme.collapseComposerWhenIdle &&
        !runtime.shouldSuppressFocus,
      focused: keyboardHeld,
      recording: options.recording(),
    }),
  );

  let foldTween: ComposerFoldTween | null = null;
  let geometryBeforeFold: FoldGeometry | null = null;
  let hasPainted = false;
  let prevTabId = untrack(() => options.tabId());
  let prevEnabled = untrack(() => options.enabled());
  let prevCollapsed = untrack(() => isCollapsed);
  let shouldAnimateFold = false;
  $effect(() => {
    let cancelled = false;
    void afterPaint().then(() => {
      if (!cancelled) hasPainted = true;
    });
    return () => { cancelled = true; };
  });
  $effect.pre(() => {
    const collapsed = isCollapsed;
    const currentTabId = options.tabId();
    const currentEnabled = options.enabled();
    const collapsedChanged = collapsed !== prevCollapsed;
    prevCollapsed = collapsed;
    shouldAnimateFold =
      collapsedChanged &&
      hasPainted &&
      !untrack(() => !!options.loading?.()) &&
      currentTabId === prevTabId &&
      currentEnabled === prevEnabled;
    prevTabId = currentTabId;
    prevEnabled = currentEnabled;
    geometryBeforeFold = shouldAnimateFold ? untrack(() => {
      const root = options.root();
      const surface = root && composerSurfaceOf(root);
      return surface ? measureFold(surface) : null;
    }) : null;
  });
  $effect(() => {
    const collapsed = isCollapsed;
    untrack(() => {
      const root = options.root();
      const surface = root && composerSurfaceOf(root);
      surface?.toggleAttribute(COMPOSER_COLLAPSED_ATTRIBUTE, collapsed);
      foldTween = surface && shouldAnimateFold
        ? tweenComposerFold(surface, geometryBeforeFold, collapsed)
        : null;
    });
    return () => foldTween?.cancel();
  });

  return {
    get collapsed() { return isCollapsed; },
    handleFocusIn: handleComposerFocusIn,
    handleFocusOut: handleComposerFocusOut,
  };
}
