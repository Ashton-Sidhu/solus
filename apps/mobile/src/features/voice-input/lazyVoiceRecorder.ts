import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { throwIfVoiceTranscriptionAborted, type VoiceRecorder } from "./voice-types";

type Subscription = { remove(): void };

export interface VoiceRecordingInput {
  readonly uid: string;
  readonly name: string;
  readonly type: string;
}

export interface NativeVoiceRecorder<TStatus, TRecorderState> {
  readonly uri: string | null;
  prepareToRecordAsync(): Promise<void>;
  record(options: { readonly forDuration: number }): void;
  stop(): Promise<void>;
  getStatus(): TRecorderState;
  addListener(
    eventName: "recordingStatusUpdate",
    listener: (status: TStatus) => void,
  ): Subscription;
  getAvailableInputs(): ReadonlyArray<VoiceRecordingInput>;
  setInput(uid: string): void | Promise<void>;
  cancelInputSelection?(): void;
}

export interface LazyVoiceRecorder<TRecorderState> extends VoiceRecorder {
  getStatus(): TRecorderState | null;
}

export function createLazyVoiceRecorder<TStatus, TRecorderState>(input: {
  readonly create: () => NativeVoiceRecorder<TStatus, TRecorderState>;
  readonly onStatus: (status: TStatus) => void;
  readonly selectInput?: (inputs: ReadonlyArray<VoiceRecordingInput>) => VoiceRecordingInput | null;
}): LazyVoiceRecorder<TRecorderState> {
  let recorder: NativeVoiceRecorder<TStatus, TRecorderState> | null = null;

  return {
    get uri() {
      return recorder ? recorder.uri : null;
    },
    prepareToRecordAsync(signal) {
      if (!recorder) {
        recorder = input.create();
        recorder.addListener("recordingStatusUpdate", input.onStatus);
      }
      const prepared = recorder;
      return prepared.prepareToRecordAsync().then(async () => {
        if (signal) throwIfVoiceTranscriptionAborted(signal);
        if (!input.selectInput) return;
        let selected: VoiceRecordingInput | null;
        try {
          selected = input.selectInput(prepared.getAvailableInputs());
        } catch {
          return;
        }
        if (!selected) return;
        const uid = selected.uid;
        const abandoned = Promise.withResolvers<void>();
        const abandon = () => {
          prepared.cancelInputSelection?.();
          abandoned.resolve();
        };
        signal?.addEventListener("abort", abandon, { once: true });
        try {
          await Promise.race([
            new Promise<void>((resolve) => resolve(prepared.setInput(uid))).catch(() => {}),
            abandoned.promise,
          ]);
          if (signal) throwIfVoiceTranscriptionAborted(signal);
        } finally {
          signal?.removeEventListener("abort", abandon);
        }
      });
    },
    record(options) {
      if (!recorder) throw new Error(m(msg("The voice recorder isn’t ready. Try again.")));
      recorder.record(options);
    },
    stop() {
      return recorder ? recorder.stop() : Promise.resolve();
    },
    getStatus() {
      return recorder ? recorder.getStatus() : null;
    },
  };
}
