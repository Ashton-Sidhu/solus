import { replaceTextRange } from "@solus-mobile/lib/shared/composerTrigger";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import {
  isVoiceTranscriptionError,
  type AttachRecording,
  type PreparedVoiceTranscription,
  type VoiceDraftSnapshot,
  type VoiceInputState,
  type VoiceRecorder,
  type VoiceRecorderStatus,
  type VoiceTranscriber,
} from "./voice-types";

export const VOICE_RECORDING_LIMIT_SECONDS = 5 * 60;

export function voiceInputBlocksSubmission(state: VoiceInputState): boolean {
  return (
    state.phase === "preparing" || state.phase === "recording" || state.phase === "saving" || state.phase === "transcribing"
  );
}

export type VoiceInputControllerDependencies = {
  readonly recorder: VoiceRecorder;
  readonly audioRecorder: VoiceRecorder;
  readonly getTranscriber: () => VoiceTranscriber | null;
  readonly requestPermission: () => Promise<{
    readonly granted: boolean;
    readonly canAskAgain: boolean;
  }>;
  readonly configureRecording: () => Promise<void>;
  readonly releaseRecording: () => Promise<void>;
  readonly deleteRecording: (uri: string) => void;
  readonly readDraft: () => VoiceDraftSnapshot | null;
  readonly flushDraft?: () => Promise<void> | undefined;
  readonly commitDraft: (
    text: string,
    selection: { readonly start: number; readonly end: number },
  ) => void;
  readonly onStateChange: (state: VoiceInputState) => void;
};

type TranscriptCommitResult =
  | {
      readonly kind: "commit";
      readonly text: string;
      readonly selection: { readonly start: number; readonly end: number };
    }
  | { readonly kind: "stale" }
  | { readonly kind: "empty" };

const WORD_SPACELESS_LANGUAGES = new Set(["ja", "zh", "cmn", "yue", "th", "lo", "km", "my"]);

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

function mapPosition(before: string, text: string, position: number, suffixFirst: boolean) {
  const shared = Math.min(before.length, text.length);
  const matchesFromEnd = (offset: number) =>
    before[before.length - 1 - offset] === text[text.length - 1 - offset];
  let prefix = 0;
  let suffix = 0;
  const scanSuffix = (limit: number) => {
    while (suffix < limit && matchesFromEnd(suffix)) suffix += 1;
    if (suffix > 0 && isLowSurrogate(before.charCodeAt(before.length - suffix))) suffix -= 1;
  };
  if (suffixFirst) scanSuffix(shared);
  while (prefix < shared - suffix && before[prefix] === text[prefix]) prefix += 1;
  if (prefix > 0 && isHighSurrogate(before.charCodeAt(prefix - 1))) prefix -= 1;
  if (!suffixFirst) scanSuffix(shared - prefix);
  if (position < prefix) return position;
  if (position >= before.length - suffix) return position + text.length - before.length;
  return text.length - suffix;
}

function transcriptRange(captured: VoiceDraftSnapshot, current: VoiceDraftSnapshot) {
  const { text } = current;
  if (current.appendTranscript) return { start: text.length, end: text.length };
  if (text === captured.text) return captured.selection;
  const end = Math.max(
    mapPosition(captured.text, text, captured.selection.end, false),
    mapPosition(captured.text, text, captured.selection.end, true),
  );
  return { start: end, end };
}

function resolveTranscriptCommit(
  captured: VoiceDraftSnapshot,
  current: VoiceDraftSnapshot | null,
  transcript: string,
  locale: string,
): TranscriptCommitResult {
  if (!current || current.ownerKey !== captured.ownerKey) {
    return { kind: "stale" };
  }

  const replacement = transcript.trim();
  if (replacement.length === 0) {
    return { kind: "empty" };
  }

  const { text } = current;
  const { start, end } = transcriptRange(captured, current);
  const isEmptySelection = start === end;
  const language = locale.split(/[-_]/)[0]!.toLowerCase();
  let insertion = replacement;
  if (isEmptySelection && !WORD_SPACELESS_LANGUAGES.has(language)) {
    const auto = language === "auto";
    const left = text.slice(Math.max(0, start - 2), start);
    const right = text.slice(start, start + 2);
    const leftEdge = auto ? /[A-Za-z0-9.!?,:;)\]}'"]$/ : /(?:\p{L}|\p{M}|\p{N}|[.!?,:;)\]}'"])$/u;
    const rightEdge = auto ? /^[A-Za-z0-9([{'"]/ : /^[\p{L}\p{M}\p{N}([{'"]/u;
    const leftNeedsBoundary =
      (!auto || /^[\p{Script=Latin}\p{N}]/u.test(replacement)) &&
      leftEdge.test(left) &&
      (!right || /^\s/.test(right));
    const rightNeedsBoundary =
      (!auto || /(?:\p{Script=Latin}|\p{N})$/u.test(replacement)) &&
      rightEdge.test(right) &&
      (!left || /\s$/.test(left));
    insertion = `${leftNeedsBoundary ? " " : ""}${replacement}${rightNeedsBoundary ? " " : ""}`;
  }

  const result = replaceTextRange(text, start, end, insertion);
  return {
    kind: "commit",
    text: result.text,
    selection: current.appendTranscript && current.selection.start !== text.length
      ? current.selection
      : { start: result.cursor, end: result.cursor },
  };
}

type RecordingClaim = {
  abandoned: boolean;
  readonly released: Promise<void>;
  readonly release: () => void;
};

let activeClaim: RecordingClaim | null = null;
let activeTranscriptionOperation: Promise<unknown> | null = null;

function acquireClaim(): RecordingClaim | null {
  if (activeClaim) return null;
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const claim = { abandoned: false, released, release };
  activeClaim = claim;
  return claim;
}

function releaseClaim(claim: RecordingClaim | null): void {
  if (claim && activeClaim === claim) {
    activeClaim = null;
    claim.release();
  }
}

async function runTranscriptionOperation<T>(operation: () => Promise<T>): Promise<T> {
  if (activeTranscriptionOperation) {
    throw new Error("voice-operation-busy");
  }

  const promise = operation();
  activeTranscriptionOperation = promise;
  try {
    return await promise;
  } finally {
    if (activeTranscriptionOperation === promise) activeTranscriptionOperation = null;
  }
}

function isBusyError(error: unknown): boolean {
  return error instanceof Error && error.message === "voice-operation-busy";
}

function preparationFailure(error: unknown): string {
  if (isBusyError(error)) {
    return m(msg("Voice transcription is still finishing. Try again shortly."));
  }
  if (!isVoiceTranscriptionError(error)) {
    return m(msg("Could not prepare voice transcription."));
  }
  if (error.code === "unsupported-locale") {
    return m(msg("Voice transcription is not available for this language."));
  }
  return error.message.trim() ? error.message : m(msg("Could not prepare voice transcription."));
}

function transcriptionFailure(error: unknown): string {
  if (isBusyError(error)) {
    return m(msg("Voice transcription is still finishing. Try again shortly."));
  }
  return isVoiceTranscriptionError(error)
    ? error.message
    : m(msg("Could not transcribe this recording."));
}

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

export class VoiceInputController {
  private readonly dependencies: VoiceInputControllerDependencies;
  private state: VoiceInputState = IDLE_STATE;
  private operationToken = 0;
  private claim: RecordingClaim | null = null;
  private transcription: PreparedVoiceTranscription | null = null;
  private liveTranscription: Promise<{ text: string | null } | { error: unknown }> | null = null;
  private transcriptionAbortController: AbortController | null = null;
  private capturedDraft: VoiceDraftSnapshot | null = null;
  private recordingUri: string | null = null;
  private readonly ownedRecordingUris = new Set<string>();
  private recordingConfigured = false;
  private finishing = false;
  private attachRecording: AttachRecording | undefined;

  private get recorder(): VoiceRecorder {
    return this.attachRecording ? this.dependencies.audioRecorder : this.dependencies.recorder;
  }

  constructor(dependencies: VoiceInputControllerDependencies) {
    this.dependencies = dependencies;
  }

  get currentState(): VoiceInputState {
    return this.state;
  }

  async start(attachRecording?: AttachRecording): Promise<void> {
    if (this.state.phase !== "idle" && this.state.phase !== "error") return;
    const initiatingDraft = this.dependencies.readDraft();
    if (!initiatingDraft) {
      this.setError(m(msg("This draft is no longer available.")), "retry");
      return;
    }
    let claim: RecordingClaim | null = null;
    const operationToken = ++this.operationToken;
    this.setState({ phase: "preparing", error: null, errorAction: null });

    try {
      for (
        let previousClaim = activeClaim;
        previousClaim?.abandoned;
        previousClaim = activeClaim
      ) {
        await previousClaim.released;
        if (!this.isCurrent(operationToken)) return;
      }
      claim = acquireClaim();
      if (!claim) {
        this.setError(m(msg("Another voice recording is already active.")), "retry");
        return;
      }
      this.claim = claim;
      this.attachRecording = attachRecording;
      const abortController = new AbortController();
      this.transcriptionAbortController = abortController;

      const transcriber = attachRecording ? null : this.dependencies.getTranscriber();
      if (!attachRecording && !transcriber) {
        this.setError(m(msg("Voice transcription is not available.")), null);
        return;
      }

      const permission = await this.dependencies.requestPermission();
      if (!this.isCurrent(operationToken)) return;
      if (!permission.granted) {
        this.setError(
          m(msg("Microphone access is required for voice input.")),
          permission.canAskAgain ? "retry" : "settings",
        );
        return;
      }

      try {
        this.transcription = transcriber
          ? await runTranscriptionOperation(() => transcriber.prepare({ signal: abortController.signal }))
          : null;
      } catch (error) {
        if (this.isCurrent(operationToken)) this.setError(preparationFailure(error), "retry");
        return;
      }
      if (!this.isCurrent(operationToken)) return;

      await this.dependencies.configureRecording();
      this.recordingConfigured = true;
      if (!this.isCurrent(operationToken)) return;
      await this.recorder.prepareToRecordAsync(abortController.signal);
      if (!this.isCurrent(operationToken)) return;
      this.recordingUri = this.recorder.uri;
      this.rememberRecordingUri(this.recordingUri);

      const capturedDraft = this.dependencies.readDraft();
      if (!capturedDraft || capturedDraft.ownerKey !== initiatingDraft.ownerKey) {
        this.setError(m(msg("This draft is no longer available.")), "retry");
        return;
      }
      this.capturedDraft = capturedDraft;
      if (this.transcription?.start && this.recordingUri) {
        const start = this.transcription.start;
        const uri = this.recordingUri;
        this.liveTranscription = runTranscriptionOperation(() =>
          start(uri, { signal: abortController.signal }),
        ).then(
          (text) => ({ text }),
          (error: unknown) => {
            if (this.isCurrent(operationToken) && this.state.phase === "recording") {
              void this.discardRecording(transcriptionFailure(error));
            }
            return { error };
          },
        );
      }
      this.recorder.record({ forDuration: VOICE_RECORDING_LIMIT_SECONDS });
      this.setState({ phase: "recording", error: null, errorAction: null });
    } catch {
      if (this.isCurrent(operationToken)) {
        this.setError(m(msg("Could not start voice recording.")), "retry");
      }
    } finally {
      if (claim && this.claim === claim) {
        if (this.isCurrent(operationToken) && this.state.phase === "error") {
          await this.releaseResources();
        } else if (!this.isCurrent(operationToken) && !this.finishing) {
          await this.releaseResources();
        }
      }
    }
  }

  stop(): Promise<void> {
    if (this.state.phase !== "recording") return Promise.resolve();
    return this.finishRecording(false, null);
  }

  cancel(): void {
    switch (this.state.phase) {
      case "idle":
        return;
      case "error":
        this.deleteOwnedRecordings();
        this.setState(IDLE_STATE);
        return;
      case "recording":
        void this.discardRecording(null);
        return;
      case "preparing":
      case "saving":
      case "transcribing":
        this.invalidateOperation();
        this.setState(IDLE_STATE);
        return;
    }
  }

  appMovedToBackground(): Promise<void> | void {
    return this.interruptRecording(
      this.state.phase === "preparing"
        ? m(msg("Voice input stopped when the app moved to the background."))
        : undefined,
    );
  }

  handleRecorderStatus(status: VoiceRecorderStatus): Promise<void> | void {
    if (this.state.phase !== "recording") return;
    if (status.url && this.recordingUri && status.url !== this.recordingUri) return;
    if (status.hasError) {
      return this.interruptRecording(status.error ?? undefined, status.url);
    }
    if (status.isFinished) {
      if (!status.url) {
        return this.interruptRecording();
      }
      return this.finishRecording(true, status.url);
    }
  }

  private interruptRecording(
    message: string = m(msg("Voice recording was interrupted.")),
    completedUri: string | null = null,
  ): Promise<void> | void {
    if (this.state.phase === "preparing") {
      this.invalidateOperation();
      this.setError(message, "retry");
      return;
    }
    if (this.state.phase !== "recording") return;
    this.rememberRecordingUri(completedUri);
    this.recordingUri = completedUri ?? this.recordingUri;
    return this.discardRecording(message);
  }

  private async finishRecording(
    alreadyStopped: boolean,
    completedUri: string | null,
  ): Promise<void> {
    if (this.finishing || this.state.phase !== "recording") return;
    this.finishing = true;
    const operationToken = this.operationToken;
    this.setState({ phase: this.attachRecording ? "saving" : "transcribing", error: null, errorAction: null });

    try {
      if (!alreadyStopped) await this.recorder.stop();
      await this.releaseAudioSession();
      this.recordingUri = completedUri ?? this.recorder.uri ?? this.recordingUri;
      this.rememberRecordingUri(this.recordingUri);
      if (!this.isCurrent(operationToken)) return;
      const transcription = this.transcription;
      const recordingUri = this.recordingUri;
      if (
        !recordingUri ||
        !this.transcriptionAbortController ||
        !this.capturedDraft
      ) {
        this.setError(m(msg("Could not finish voice recording.")), "retry");
        return;
      }

      const signal = this.transcriptionAbortController.signal;
      const capturedDraft = this.capturedDraft;
      if (this.attachRecording) {
        try {
          if (this.dependencies.readDraft()?.ownerKey !== capturedDraft.ownerKey) {
            throw new Error(m(msg("This draft is no longer available.")));
          }
          await this.attachRecording(recordingUri, signal);
          if (this.isCurrent(operationToken)) this.setState(IDLE_STATE);
        } catch (error) {
          if (this.isCurrent(operationToken)) {
            this.setError(error instanceof Error ? error.message : m(msg("Could not attach the recording.")), "retry");
          }
        }
        return;
      }
      if (!transcription) {
        this.setError(m(msg("Voice transcription is not available.")), null);
        return;
      }
      let transcript: string;
      try {
        const live = this.liveTranscription ? await this.liveTranscription : null;
        if (live && "error" in live) throw live.error;
        transcript =
          live?.text ??
          (await runTranscriptionOperation(() =>
            transcription.transcribe(recordingUri, { signal }),
          ));
      } catch (error) {
        if (this.isCurrent(operationToken)) this.setError(transcriptionFailure(error), "retry");
        return;
      }
      if (!this.isCurrent(operationToken)) return;

      await this.commitTranscript(operationToken, capturedDraft, transcript, transcription.locale);
    } catch {
      if (this.isCurrent(operationToken)) {
        this.setError(m(msg("Could not finish voice recording.")), "retry");
      }
    } finally {
      this.finishing = false;
      await this.releaseResources();
    }
  }

  private async commitTranscript(
    operationToken: number,
    capturedDraft: VoiceDraftSnapshot,
    transcript: string,
    locale: string,
  ): Promise<void> {
    const flush = this.dependencies.flushDraft?.();
    if (flush) {
      await flush;
      if (!this.isCurrent(operationToken)) return;
    }
    const result = resolveTranscriptCommit(
      capturedDraft,
      this.dependencies.readDraft(),
      transcript,
      locale,
    );
    if (result.kind === "stale") {
      this.setError(
        m(msg("The draft changed while voice input was running. The transcript was not added.")),
        "retry",
      );
      return;
    }
    if (result.kind === "empty") {
      this.setError(m(msg("No speech was detected.")), "retry");
      return;
    }

    this.dependencies.commitDraft(result.text, result.selection);
    this.setState(IDLE_STATE);
  }

  private async discardRecording(error: string | null): Promise<void> {
    this.invalidateOperation();
    this.setState(error ? { phase: "error", error, errorAction: "retry" } : IDLE_STATE);
    await this.releaseResources();
  }

  private async releaseResources(): Promise<void> {
    this.transcriptionAbortController?.abort();
    this.rememberRecordingUri(this.recordingUri);
    try {
      this.rememberRecordingUri(this.recorder.uri);
    } catch {}
    if (this.recordingConfigured) {
      try {
        await this.recorder.stop();
      } catch {}
    }
    await this.liveTranscription;
    this.liveTranscription = null;
    this.recordingUri = null;
    this.deleteOwnedRecordings();
    await this.releaseAudioSession();
    releaseClaim(this.claim);
    this.claim = null;
    this.capturedDraft = null;
    this.transcription = null;
    this.attachRecording = undefined;
    this.transcriptionAbortController = null;
  }

  private deleteOwnedRecordings(): void {
    for (const uri of this.ownedRecordingUris) {
      try {
        this.dependencies.deleteRecording(uri);
      } catch {}
    }
    this.ownedRecordingUris.clear();
  }

  private rememberRecordingUri(uri: string | null): void {
    if (uri) this.ownedRecordingUris.add(uri);
  }

  private async releaseAudioSession(): Promise<void> {
    if (!this.recordingConfigured) return;
    try {
      await this.dependencies.releaseRecording();
      this.recordingConfigured = false;
    } catch {}
  }

  private invalidateOperation(): void {
    this.operationToken += 1;
    if (this.claim) this.claim.abandoned = true;
    this.transcriptionAbortController?.abort();
  }

  private isCurrent(operationToken: number): boolean {
    return operationToken === this.operationToken;
  }

  private setError(error: string, errorAction: VoiceInputState["errorAction"]): void {
    this.setState({ phase: "error", error, errorAction });
  }

  private setState(state: VoiceInputState): void {
    this.state = state;
    this.dependencies.onStateChange(state);
  }
}
