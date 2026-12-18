import { useListened } from "@solus-mobile/app/app-context";
import { microphonesPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { AudioModule, RecordingPresets, type RecordingStatus } from "expo-audio";
import { File } from "expo-file-system";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { Platform } from "react-native";
import { makeMutable } from "react-native-reanimated";

import { subscribeAppActive } from "../../lib/appState";
import {
  acquireAudioSession,
  activateAudioSession,
  releaseAudioSession,
} from "../../lib/audioSession";
import {
  microphoneOrder,
  preferredMicrophoneInput,
  rememberMicrophones,
} from "../../lib/microphonePriority";
import { createVoiceRecorder } from "../../native/voiceRecorder";
import { getLocalVoiceTranscriber } from "../../native/voiceTranscription";
import { solus } from "../../runtime";
import { createLazyVoiceRecorder, type VoiceRecordingInput } from "./lazyVoiceRecorder";
import { voiceInputBlocksSubmission } from "./voice-controller";
import { VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";
import { VoiceInputSession } from "./voiceInputSession";
import { createVoiceRecordingPermission } from "./voiceRecordingPermission";

const { ios: IOS_RECORDING_OPTIONS, android: ANDROID_RECORDING_OPTIONS } =
  RecordingPresets.HIGH_QUALITY;
const VOICE_RECORDING_OPTIONS = {
  extension: RecordingPresets.HIGH_QUALITY.extension,
  sampleRate: RecordingPresets.HIGH_QUALITY.sampleRate,
  numberOfChannels: RecordingPresets.HIGH_QUALITY.numberOfChannels,
  bitRate: RecordingPresets.HIGH_QUALITY.bitRate,
  isMeteringEnabled: true,
  ...(Platform.OS === "ios" ? IOS_RECORDING_OPTIONS : ANDROID_RECORDING_OPTIONS),
};

function keepScreenAwake(tag: string): () => void {
  const activation = activateKeepAwakeAsync(tag);
  void activation.catch(() => {});
  return () => void activation.then(() => deactivateKeepAwake(tag)).catch(() => {});
}

function savedMicrophoneOrder() {
  return microphoneOrder(
    solus.devicePreferences.get(microphonesPreference),
    Platform.OS === "android" ? "android" : "ios",
  );
}

export const voiceAudioLevels = makeMutable<ReadonlyArray<number>>(
  Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0),
);
let keepAwakeSequence = 0;
let audioToken: ReturnType<typeof acquireAudioSession> | null = null;

const permission = createVoiceRecordingPermission(() => {
  void voiceInput.controller.appMovedToBackground();
});
const recordingHandlers = {
  onStatus: (status: RecordingStatus) => {
    void voiceInput.controller.handleRecorderStatus({
      isFinished: status.isFinished,
      hasError: status.hasError || status.mediaServicesDidReset === true,
      error: status.error,
      url: status.url,
    });
  },
  selectInput: (inputs: readonly VoiceRecordingInput[]) => {
    const known = savedMicrophoneOrder();
    const order = rememberMicrophones(known, inputs);
    if (order !== known) solus.devicePreferences.set(microphonesPreference, order);
    return preferredMicrophoneInput(inputs, order);
  },
};
const recorder = createLazyVoiceRecorder({
  ...recordingHandlers,
  create: () => createVoiceRecorder(VOICE_RECORDING_OPTIONS),
});
const audioRecorder = createLazyVoiceRecorder({
  ...recordingHandlers,
  create: () => new AudioModule.AudioRecorder(VOICE_RECORDING_OPTIONS),
});

export const voiceInput: VoiceInputSession = new VoiceInputSession({
  recorder,
  audioRecorder,
  requestPermission: permission.requestPermission,
  configureRecording: async () => {
    const token = acquireAudioSession("recording");
    audioToken = token;
    try {
      const builtInMicFirst =
        Platform.OS === "ios" && savedMicrophoneOrder()[0]?.kind === "builtIn";
      await activateAudioSession(token, { allowBluetoothRecording: !builtInMicFirst });
    } catch (error) {
      await releaseAudioSession(token).catch(() => {});
      throw error;
    }
  },
  releaseRecording: async () => {
    if (audioToken) await releaseAudioSession(audioToken);
    audioToken = null;
  },
  deleteRecording: (uri) => new File(uri).delete(),
  sampleRecording: (rawAudio) => {
    const status = (rawAudio ? audioRecorder : recorder).getStatus();
    return status?.isRecording
      ? { durationMillis: status.durationMillis, metering: status.metering }
      : null;
  },
  publishAudioLevels: (levels) => voiceAudioLevels.set(levels),
  keepAwake: () => keepScreenAwake(`voice-input:${++keepAwakeSequence}`),
});

let transcriberRead = 0;
function readTranscriber() {
  const read = ++transcriberRead;
  void getLocalVoiceTranscriber()
    .catch(() => null)
    .then((transcriber) => {
      if (read === transcriberRead) voiceInput.setTranscriber(transcriber);
    });
}
readTranscriber();
subscribeAppActive(readTranscriber);

export const stopVoiceInput = () => voiceInput.controller.stop();
export const cancelVoiceInput = () => voiceInput.controller.cancel();

export function useGlobalVoiceInput() {
  const snapshot = useListened(voiceInput.changes, () => voiceInput.snapshot);
  return {
    ...snapshot,
    audioLevels: voiceAudioLevels,
    isBusy: voiceInputBlocksSubmission(snapshot.state),
    session: voiceInput,
    stop: stopVoiceInput,
    cancel: cancelVoiceInput,
  };
}
