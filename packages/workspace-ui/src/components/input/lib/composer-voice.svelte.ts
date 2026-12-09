import { untrack } from "svelte";
import { getSettingsContext, getWorkspaceContext, getClientShellContext, hosts } from "../../../contexts";
import type { PromptDelivery } from "@solus/contracts/types";
import type PromptEditor from "../../ui/PromptEditor.svelte";
import { dictation, isDictationTarget } from "../../../lib/dictation.svelte";
import { useKeybinding } from "../../../lib/keybindings/use-keybinding.svelte";
import { requestInputFocus } from "../../../lib/inputFocus";
import { toasts } from "../../../lib/toasts";
import { dictationInsertion } from "./dictation-text";
import { VoiceRetryTracker } from "./voice-retry.svelte";
import { getOwnerWindow } from "../../../lib/owner-window";

interface ComposerVoiceOptions {
  ownerId: () => string;
  prompt: () => { text: string };
  active: () => boolean;
  isPrimary: () => boolean;
  isReadOnly: () => boolean;
  isConnecting: () => boolean;
  isBusy: () => boolean;
  text: () => string;
  editor: () => ReturnType<typeof PromptEditor> | null;
  sendPrompt: (text: string, options?: { refocus?: boolean; delivery?: PromptDelivery; background?: boolean }) => boolean;
}

export function useComposerVoice(options: ComposerVoiceOptions) {
  const theme = getSettingsContext();
  const session = getWorkspaceContext();
  const clientShell = getClientShellContext();
  const ownerWindow = getOwnerWindow();
  const voiceHost = $derived(hosts.transcription);
  const voiceModeEnabled = $derived(theme.voiceModeEnabled);
  const voice = dictation;
  const voiceRetry = new VoiceRetryTracker();
  let retryClock = $state(Date.now());

  const ownsVoice = $derived(voice.messageOwner === options.ownerId());
  const voiceState = $derived(
    ownsVoice && voice.mode === "message" ? voice.state : "idle",
  );

  const isListening = $derived(
    voiceState === "recording" ||
      (voiceState === "transcribing" && voiceModeEnabled) ||
      (voiceState === "idle" && voiceModeEnabled && voice.starting),
  );
  const voiceControlState = $derived<"idle" | "recording" | "transcribing">(
    voice.starting && isListening ? "recording" : voiceState,
  );

  const micHoldsBarOpen = $derived(
    isListening ||
      voiceState !== "idle" ||
      (ownsVoice && voice.mode === "message" && voice.starting),
  );

  function transcriptHandler() {
    const prompt = options.prompt();
    const owner = options.ownerId();
    return (transcript: string) => {
      const text = transcript.trim();
      if (!text) return;
      if (options.active() && options.ownerId() === owner && options.prompt() === prompt &&
        !options.isConnecting() && !options.isReadOnly()) {
        if (theme.autoSendVoiceTranscripts && options.sendPrompt(text, { refocus: false })) return;
        const editor = options.editor();
        if (editor) {
          editor.insertTranscript(text);
          return;
        }
      }
      prompt.text += dictationInsertion(text, prompt.text);
    };
  }

  function claimVoice(startIfEnabled = false) {
    if (!options.active() || options.isReadOnly()) return;
    const claimed = voice.claimMessageConsumer(options.ownerId(), transcriptHandler(), canAutoStart);
    if (claimed && startIfEnabled && canAutoStart()) voice.startConversational();
  }

  function toggleVoice() {
    if (voice.messageOwner?.startsWith("composer:") && voice.isMessageInFlight(voice.messageOwner)) {
      voice.stop();
      return;
    }
    voice.toggleConversationalFor(options.ownerId(), transcriptHandler(), canAutoStart);
  }

  $effect(() => {
    const owner = options.ownerId();
    if (!options.active()) return;
    if (options.isPrimary()) untrack(() => claimVoice(true));
    return () => {
      if (!voice.isMessageInFlight(owner)) voice.releaseMessageConsumer(owner);
    };
  });


  function canAutoStart(): boolean {
    const errorAllowsStart =
      voice.errorKind === null ||
      (voice.errorKind === "transient" && voiceRetry.canRetry(retryClock));
    return (
      voiceModeEnabled &&
      voiceHost?.voiceReady === true &&
      options.active() &&
      ownsVoice &&
      clientShell.visible &&
      !options.isReadOnly() &&
      errorAllowsStart &&
      voice.state === "idle" &&
      options.text().trim().length === 0 &&
      dictation.focusedTarget === null
    );
  }

  let prevVoiceErrorKind = untrack(() => voice.errorKind);
  $effect(() => {
    const kind = voice.errorKind;
    if (kind === prevVoiceErrorKind) return;
    prevVoiceErrorKind = kind;
    if (kind === null) voiceRetry.reset();
    else voiceRetry.note(kind);
  });

  let prevVoiceError = untrack(() => voice.error);
  $effect(() => {
    const error = voice.error;
    if (error === prevVoiceError) return;
    prevVoiceError = error;
    if (error && options.active() && ownsVoice) {
      toasts.error("Dictation unavailable", { description: error });
    }
  });

  $effect(() => {
    const nextRetryAt = voiceRetry.nextRetryAt;
    if (!nextRetryAt) return;
    const delayMs = Math.max(0, nextRetryAt - Date.now());
    const timer = window.setTimeout(() => {
      retryClock = Date.now();
    }, delayMs);
    return () => window.clearTimeout(timer);
  });

  $effect(() => {
    if (
      options.active() &&
      ownsVoice &&
      options.isReadOnly() &&
      (voiceState === "recording" || voice.starting)
    )
      voice.cancel();
    if (options.isReadOnly()) options.editor()?.clearCompletions();
  });

  let previousShellVisible = untrack(() => clientShell.visible);
  $effect(() => {
    const visible = clientShell.visible;
    const becameVisible = visible && !previousShellVisible;
    previousShellVisible = visible;
    if (!options.active()) return;
    if (becameVisible && options.isPrimary() && !session.ui.unifiedPickerOpen && !options.isReadOnly())
      requestInputFocus();
    if (!visible && !hosts.device && ownsVoice && (voiceState === "recording" || voice.starting))
      voice.cancel();
  });

  let prevVoiceMode = untrack(() => voiceModeEnabled);
  let prevVisible = untrack(() => clientShell.visible);
  let prevIsBusy = untrack(() => options.isBusy());
  let prevVoiceState = untrack(() => voiceState);
  let prevDictationFocus = untrack(() => dictation.focusedTarget);
  let prevVoiceModelReady = untrack(() => voiceHost?.voiceReady === true);
  $effect(() => {
    if (!ownsVoice) return;
    const enabled = voiceModeEnabled;
    const visible = clientShell.visible;
    const busy = options.isBusy();
    const vstate = voiceState;
    const dictationFocus = dictation.focusedTarget;
    const modelReady = voiceHost?.voiceReady === true;
    const retryReady =
      voice.errorKind === "transient" && voiceRetry.canRetry(retryClock);

    if (prevVoiceMode && !enabled && (vstate === "recording" || voice.starting))
      voice.cancel();
    if (!prevVoiceMode && enabled) {
      voiceRetry.reset();
      voice.clearError();
    }

    const shouldArm =
      (enabled && !prevVoiceMode) ||
      (visible && !prevVisible) ||
      (prevIsBusy && !busy) ||
      (!prevVoiceModelReady && modelReady) ||
      retryReady ||
      (prevVoiceState === "transcribing" && vstate === "idle") ||
      (prevDictationFocus !== null && dictationFocus === null);

    prevVoiceMode = enabled;
    prevVisible = visible;
    prevIsBusy = busy;
    prevVoiceState = vstate;
    prevDictationFocus = dictationFocus;
    prevVoiceModelReady = modelReady;

    if (shouldArm && canAutoStart()) voice.startConversational();
  });

  useKeybinding(
    "voice.toggle-mode",
    () => theme.setDevice("voiceModeEnabled", !theme.voiceModeEnabled),
    {
      enabled: () => options.active() && ownsVoice && !options.isReadOnly(),
    },
  );
  useKeybinding("voice.toggle-recorder", toggleVoice, {
    enabled: () =>
      options.active() &&
      (ownsVoice ||
        (!!voice.messageOwner?.startsWith("composer:") && voice.isMessageInFlight(voice.messageOwner))) &&
      !options.isReadOnly() &&
      voiceHost?.transcribes === true &&
      !isDictationTarget(ownerWindow.document.activeElement),
  });

  return {
    get retryExhausted() { return voiceRetry.exhausted; },
    get ownsVoice() { return ownsVoice; },
    get state() { return voiceState; },
    get isListening() { return isListening; },
    get controlState() { return voiceControlState; },
    get holdsBarOpen() { return micHoldsBarOpen; },
    claim: claimVoice,
    toggle: toggleVoice,
  };
}
