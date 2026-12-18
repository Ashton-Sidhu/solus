import { onDestroy, untrack } from "svelte";
import { getSettingsContext, getWorkspaceContext, getClientShellContext, hosts } from "../../../contexts";
import { serverConnections } from "@solus/client-core/server-connections";
import { acceptsAudio, agentForProject } from "@solus/contracts/provider-instance-models";
import { uploadFileObjects } from "./attachment-uploads.svelte";
import type { AgentId, IpcContext, Prompt } from "@solus/contracts/types";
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
  prompt: () => Prompt;
  attachmentHost: () => { serverId: string; ctx: IpcContext };
  canAttach: () => boolean;
  provider: () => AgentId;
  model: () => string | null | undefined;
  cwd: () => string;
  sendRecording: () => void;
  active: () => boolean;
  isPrimary: () => boolean;
  isReadOnly: () => boolean;
  isConnecting: () => boolean;
  isBusy: () => boolean;
  text: () => string;
  editor: () => ReturnType<typeof PromptEditor> | null;
  composing: () => boolean;
  preparation: () => { failed: boolean } | undefined;
  uploading: () => boolean;
  send: () => boolean;
}

export function useComposerVoice(options: ComposerVoiceOptions) {
  const theme = getSettingsContext();
  const session = getWorkspaceContext();
  const clientShell = getClientShellContext();
  const ownerWindow = getOwnerWindow();
  const voiceHost = $derived(hosts.transcription);
  const canRecord = $derived.by(() => {
    if (!theme.rawAudio || !options.canAttach()) return false;
    const host = hosts.get(options.attachmentHost().serverId);
    if (!host.capabilityRecord?.attachUpload) return false;
    const agent = host.machineInfo?.agents.find((agent) => agent.id === options.provider());
    return !!agent && acceptsAudio(agentForProject(agent, options.cwd()), options.model());
  });
  const voiceModeEnabled = $derived(theme.voiceModeEnabled && !canRecord);
  const voice = dictation;
  const voiceRetry = new VoiceRetryTracker();
  let retryClock = $state(Date.now());

  let pendingSend = $state.raw<{ send: () => boolean; preparation?: { failed: boolean } } | null>(null);
  let mounted = true;
  let result = $state.raw<{ prompt: { text: string }; owner: string; text: string } | null>(null);
  const ownsVoice = $derived(voice.messageOwner === options.ownerId());
  const voiceState = $derived(
    result ? "transcribing" : ownsVoice && voice.mode === "message" ? voice.state : "idle",
  );

  const isListening = $derived(
    voiceState === "recording" ||
      (voiceState === "transcribing" && voiceModeEnabled) ||
      (ownsVoice && voice.mode === "message" && voice.starting),
  );
  const voiceControlState = $derived<"idle" | "recording" | "transcribing">(
    voice.starting && isListening ? "recording" : voiceState,
  );

  const micHoldsBarOpen = $derived(
    isListening ||
      voiceState !== "idle" ||
      (ownsVoice && voice.mode === "message" && voice.starting),
  );

  function deferSend(send: () => boolean): boolean {
    if (ownsVoice && voice.rawAudio) return false;
    if (pendingSend) return true;
    if (voiceState === "idle") return ownsVoice && voice.mode === "message" && voice.starting;
    pendingSend = { send, preparation: options.preparation() };
    options.editor()?.clearCompletions();
    if (voiceState === "recording") voice.stop();
    return true;
  }

  function cancel() {
    pendingSend = null;
    result = null;
    voice.cancel();
  }

  function transcriptHandler() {
    const prompt = options.prompt();
    const owner = options.ownerId();
    return (transcript: string) => {
      const text = transcript.trim();
      if (!text) return;
      if (!mounted || !options.active() || options.ownerId() !== owner || options.prompt() !== prompt) {
        prompt.text += dictationInsertion(text, prompt.text);
        return;
      }
      result = { prompt, owner, text };
      if (theme.autoSendVoiceTranscripts && !pendingSend) {
        pendingSend = { send: options.send, preparation: options.preparation() };
      }
    };
  }

  $effect(() => () => {
    mounted = false;
    if (result) result.prompt.text += dictationInsertion(result.text, result.prompt.text);
  });

  $effect(() => {
    if (!result && !pendingSend) return;
    const current = options.active() && ownsVoice && !options.isReadOnly() && !options.isConnecting();
    if (!current || (!result && voiceState === "idle")) pendingSend = null;
    if (!result) return;
    const { prompt, owner, text } = result;
    const attached = current && options.ownerId() === owner && options.prompt() === prompt;
    if (attached && (options.composing() || options.preparation() || options.uploading())) return;
    const send = pendingSend?.preparation?.failed ? null : pendingSend?.send;
    pendingSend = null;
    result = null;
    untrack(() => {
      if (!attached || !options.editor()?.insertTranscript(text, prompt.text)) {
        prompt.text += dictationInsertion(text, prompt.text);
      }
      if (attached) send?.();
    });
  });

  function claimVoice(startIfEnabled = false) {
    if (!options.active() || options.isReadOnly()) return;
    const claimed = voice.claimMessageConsumer(options.ownerId(), transcriptHandler(), canAutoStart);
    if (claimed && startIfEnabled && canAutoStart()) voice.startConversational();
  }

  let recording = $state.raw<{ owner: string; prompt: Prompt; serverId: string } | null>(null);

  function startRecording() {
    const owner = options.ownerId();
    const prompt = options.prompt();
    const { serverId, ctx } = options.attachmentHost();
    const connection = serverConnections.connectionFor(serverId);
    if (!connection || voice.state !== "idle" || voice.starting) return;
    const generation = connection.link.sessionGeneration;
    claimVoice();
    if (!ownsVoice) return;
    recording = { owner, prompt, serverId };
    voice.startRecording(owner, async (wav, signal, send) => {
      const current = () => !signal.aborted && options.ownerId() === owner && options.prompt() === prompt &&
        options.attachmentHost().serverId === serverId && options.canAttach() && !options.isReadOnly() &&
        serverConnections.connectionFor(serverId) === connection && connection.link.sessionGeneration === generation;
      if (!current()) throw new Error("The draft or host changed. Record again.");
      const names = new Set(prompt.attachments.map((item) => item.name));
      let name = "Voice.wav";
      for (let n = 2; names.has(name); n++) name = `Voice ${n}.wav`;
      const file = new File([wav], name, { type: "audio/wav" });
      const [attachment] = await uploadFileObjects(serverConnections.apiFor(serverId), ctx, serverId, [file]);
      if (!current() || !attachment) throw new Error("The draft or host changed. Record again.");
      prompt.attachments.push(attachment);
      if (send && options.active() && canRecord && !options.isConnecting()) options.sendRecording();
    });
  }

  $effect(() => {
    if (!recording) return;
    if (!voice.rawAudio || voice.messageOwner !== recording.owner) {
      recording = null;
      return;
    }
    if (options.ownerId() !== recording.owner || options.prompt() !== recording.prompt ||
        options.attachmentHost().serverId !== recording.serverId || !options.canAttach() ||
        options.isReadOnly() || (voice.starting && !canRecord)) voice.cancel();
  });

  onDestroy(() => {
    if (recording && voice.rawAudio && voice.messageOwner === recording.owner) voice.cancel();
  });

  function toggleVoice() {
    if (voice.messageOwner?.startsWith("composer:") && voice.isMessageInFlight(voice.messageOwner)) {
      voice.stop();
      return;
    }
    if (!options.active() || options.isReadOnly() || options.isConnecting()) return;
    if (canRecord) return startRecording();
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
      mounted && !result && !pendingSend && voiceModeEnabled &&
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
      toasts.error(recording ? "Recording unavailable" : "Voice input unavailable", { description: error });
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

    if (!voice.rawAudio && prevVoiceMode && !enabled && (vstate === "recording" || voice.starting))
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
      (canRecord || voice.rawAudio || voiceHost?.transcribes === true) &&
      !isDictationTarget(ownerWindow.document.activeElement),
  });

  return {
    deferSend,
    cancel,
    get waitingToSend() { return !!pendingSend; },
    get canRecord() { return canRecord; },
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
