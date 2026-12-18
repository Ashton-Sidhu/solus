import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";

export type VoiceTranscriptionOptions = {
  readonly signal: AbortSignal;
};

export type PreparedVoiceTranscription = {
  readonly locale: string;
  readonly start?: (uri: string, options: VoiceTranscriptionOptions) => Promise<string | null>;
  readonly transcribe: (uri: string, options: VoiceTranscriptionOptions) => Promise<string>;
};

export type VoiceTranscriber = {
  readonly prepare: (options: VoiceTranscriptionOptions) => Promise<PreparedVoiceTranscription>;
};

export type VoiceTranscriptionErrorCode =
  | "unavailable"
  | "unsupported-locale"
  | "preparation-failed"
  | "transcription-failed"
  | "cancelled";

export type VoiceTranscriptionError = Error & { readonly code: VoiceTranscriptionErrorCode };

export function voiceTranscriptionError(input: {
  readonly code: VoiceTranscriptionErrorCode;
  readonly message: string;
  readonly cause?: unknown;
}): VoiceTranscriptionError {
  return Object.assign(new Error(input.message, { cause: input.cause }), {
    name: "VoiceTranscriptionError",
    code: input.code,
  });
}

export function isVoiceTranscriptionError(error: unknown): error is VoiceTranscriptionError {
  return error instanceof Error && error.name === "VoiceTranscriptionError" && "code" in error;
}

export function throwIfVoiceTranscriptionAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw voiceTranscriptionError({
      code: "cancelled",
      message: m(msg("Voice transcription was cancelled.")),
    });
  }
}

export type AttachRecording = (uri: string, signal: AbortSignal) => Promise<void>;

export type VoiceInputPhase = "idle" | "preparing" | "recording" | "transcribing" | "saving" | "error";

export type VoiceInputState = {
  readonly phase: VoiceInputPhase;
  readonly rawAudio?: boolean;
  readonly error: string | null;
  readonly errorAction: "retry" | "settings" | null;
};

export type VoiceDraftSnapshot = {
  readonly appendTranscript?: boolean;
  readonly ownerKey: string;
  readonly text: string;
  readonly selection: { readonly start: number; readonly end: number };
};

export type VoiceRecorderStatus = {
  readonly isFinished: boolean;
  readonly hasError: boolean;
  readonly error: string | null;
  readonly url: string | null;
};

export interface VoiceRecorder {
  readonly uri: string | null;
  prepareToRecordAsync(signal?: AbortSignal): Promise<void>;
  record(options: { readonly forDuration: number }): void;
  stop(): Promise<void>;
}
