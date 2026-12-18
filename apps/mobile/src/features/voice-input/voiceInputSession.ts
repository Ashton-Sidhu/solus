import { Listeners } from "@solus-mobile/lib/listeners";

import { startComposerDraftOperation } from "../threads/composer-drafts";
import {
  VOICE_RECORDING_LIMIT_SECONDS,
  VoiceInputController,
  voiceInputBlocksSubmission,
  type VoiceInputControllerDependencies,
} from "./voice-controller";
import type {
  AttachRecording,
  VoiceDraftSnapshot,
  VoiceInputPhase,
  VoiceInputState,
  VoiceTranscriber,
} from "./voice-types";
import { normalizeVoiceInputDecibels, VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";

const VOICE_METERING_INTERVAL_MS = 80;
const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const SILENT_LEVELS: ReadonlyArray<number> = Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0);

export type VoiceInputTarget = {
  readonly ownerKey: string;
  readonly label?: string;
  readonly attachRecording?: AttachRecording;
  readonly readDraft: () => VoiceDraftSnapshot | null;
  readonly commitDraft: VoiceInputControllerDependencies["commitDraft"];
  readonly flushDraft?: VoiceInputControllerDependencies["flushDraft"];
};

export type VoiceInputSnapshot = {
  readonly state: VoiceInputState;
  readonly ownerKey: string | null;
  readonly label: string | null;
  readonly elapsedSeconds: number;
  readonly focusedOwners: ReadonlySet<string>;
  readonly isAvailable: boolean;
};

export type VoiceRecordingSample = {
  readonly durationMillis: number;
  readonly metering: number | undefined;
};

export type VoiceInputSessionDependencies = Omit<
  VoiceInputControllerDependencies,
  "getTranscriber" | "readDraft" | "commitDraft" | "onStateChange"
> & {
  readonly sampleRecording: (rawAudio: boolean) => VoiceRecordingSample | null;
  readonly publishAudioLevels: (levels: ReadonlyArray<number>) => void;
  readonly keepAwake: () => () => void;
};

export function createVoiceInputTarget(
  ownerKey: string,
  readText: () => string | null,
  commitDraft: VoiceInputTarget["commitDraft"],
  selection: VoiceDraftSnapshot["selection"] | { read: () => VoiceDraftSnapshot["selection"] },
): VoiceInputTarget {
  return {
    ownerKey,
    readDraft: () => {
      const text = readText();
      if (text === null) return null;
      return "read" in selection
        ? { ownerKey, text, selection: selection.read(), appendTranscript: true }
        : { ownerKey, text, selection };
    },
    commitDraft,
  };
}

export class VoiceInputSession {
  readonly changes = new Listeners();
  readonly controller: VoiceInputController;
  private readonly dependencies: VoiceInputSessionDependencies;
  private target: VoiceInputTarget | null = null;
  private resolveSend: ((committed: boolean) => void) | null = null;
  private startText: string | null = null;
  private transcriber: VoiceTranscriber | null = null;
  private current: VoiceInputSnapshot = {
    state: IDLE_STATE,
    ownerKey: null,
    label: null,
    elapsedSeconds: 0,
    focusedOwners: new Set(),
    isAvailable: false,
  };
  private audioLevels = SILENT_LEVELS;
  private releaseKeepAwake: (() => void) | null = null;
  private finishDraftOperation: (() => void) | null = null;
  private meteringInterval: ReturnType<typeof setInterval> | null = null;

  constructor(dependencies: VoiceInputSessionDependencies) {
    this.dependencies = dependencies;
    this.controller = new VoiceInputController({
      ...dependencies,
      getTranscriber: () => this.transcriber,
      onStateChange: (state) => this.handleStateChange(state),
      readDraft: () => {
        const draft = this.target?.readDraft() ?? null;
        return draft?.appendTranscript || draft?.text === this.startText ? draft : null;
      },
      flushDraft: () => this.target?.flushDraft?.(),
      commitDraft: (text, selection) => {
        if (!this.target) return;
        this.target.commitDraft(text, selection);
        this.completeSend(true);
      },
    });
  }

  get ownerKey(): string | null {
    return this.target?.ownerKey ?? null;
  }

  get label(): string | null {
    return this.target?.label ?? null;
  }

  get snapshot(): VoiceInputSnapshot {
    return this.current;
  }

  get isActiveAwayFromOwner(): boolean {
    const { state, ownerKey, focusedOwners } = this.current;
    return state.phase !== "idle" && !(ownerKey !== null && focusedOwners.has(ownerKey));
  }

  setTranscriber(transcriber: VoiceTranscriber | null): void {
    this.transcriber = transcriber;
    const isAvailable = transcriber !== null;
    if (isAvailable !== this.current.isAvailable) this.publish({ ...this.current, isAvailable });
  }

  setOwnerFocused(ownerKey: string, focused: boolean): void {
    if (this.current.focusedOwners.has(ownerKey) === focused) return;
    if (!focused && this.ownerKey === ownerKey) {
      this.completeSend(false);
    }
    const focusedOwners = new Set(this.current.focusedOwners);
    if (focused) focusedOwners.add(ownerKey);
    else focusedOwners.delete(ownerKey);
    this.publish({ ...this.current, focusedOwners });
  }

  cancel(ownerKey: string | null): void {
    if (ownerKey !== null && this.ownerKey === ownerKey) this.controller.cancel();
  }

  private completeSend(committed: boolean) {
    this.resolveSend?.(committed);
    this.resolveSend = null;
  }

  finishForSend(ownerKey: string): Promise<boolean> {
    const phase = this.controller.currentState.phase;
    if (this.ownerKey !== ownerKey || this.resolveSend || (phase !== "recording" && phase !== "transcribing")) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      this.resolveSend = resolve;
      if (phase === "recording") void this.controller.stop();
    });
  }

  retry(): Promise<void> {
    return this.target && !this.target.attachRecording ? this.start(this.target) : Promise.resolve();
  }

  start(target: VoiceInputTarget): Promise<void> {
    if (voiceInputBlocksSubmission(this.controller.currentState)) return Promise.resolve();
    this.finishDraftOperation?.();
    const draftOperation = startComposerDraftOperation(target.ownerKey);
    this.finishDraftOperation = draftOperation.finish;
    draftOperation.signal.addEventListener("abort", () => {
      if (this.target !== target) return;
      this.target = null;
      this.controller.cancel();
    }, { once: true });
    this.target = target;
    this.startText = target.readDraft()?.text ?? null;
    return this.controller.start(target.attachRecording);
  }

  private handleStateChange(state: VoiceInputState): void {
    if (state.phase === "idle" || state.phase === "error") {
      this.completeSend(false);
    }
    if (state.phase === "idle") {
      this.finishDraftOperation?.();
      this.finishDraftOperation = null;
    }
    const previousPhase = this.current.state.phase;
    let elapsedSeconds = this.current.elapsedSeconds;
    if (state.phase !== previousPhase) {
      if (previousPhase === "recording") this.stopRecordingActivity();
      if (capturesAudio(state.phase)) {
        if (this.audioLevels.some((level) => level !== 0)) this.setAudioLevels(SILENT_LEVELS);
        elapsedSeconds = 0;
      }
    }
    this.publish({
      ...this.current,
      state: this.target?.attachRecording && state.phase !== "idle" ? { ...state, rawAudio: true } : state,
      ownerKey: this.ownerKey,
      label: this.label,
      elapsedSeconds,
    });
    if (state.phase === "recording" && previousPhase !== "recording") {
      this.startRecordingActivity();
    }
  }

  private startRecordingActivity(): void {
    this.releaseKeepAwake = this.dependencies.keepAwake();
    this.sampleRecording();
    this.meteringInterval = setInterval(() => this.sampleRecording(), VOICE_METERING_INTERVAL_MS);
  }

  private stopRecordingActivity(): void {
    if (this.meteringInterval !== null) clearInterval(this.meteringInterval);
    this.meteringInterval = null;
    this.releaseKeepAwake?.();
    this.releaseKeepAwake = null;
  }

  private sampleRecording(): void {
    if (this.controller.currentState.phase !== "recording") return;
    const sample = this.dependencies.sampleRecording(!!this.target?.attachRecording);
    if (!sample) return;

    const level = normalizeVoiceInputDecibels(sample.metering);
    if (level !== 0 || this.audioLevels.some((sample) => sample !== 0)) {
      this.setAudioLevels([...this.audioLevels.slice(1), level]);
    }

    const elapsedSeconds = Math.min(
      VOICE_RECORDING_LIMIT_SECONDS,
      Math.max(0, Math.floor(sample.durationMillis / 1_000)),
    );
    if (elapsedSeconds !== this.current.elapsedSeconds) {
      this.publish({ ...this.current, elapsedSeconds });
    }
  }

  private setAudioLevels(levels: ReadonlyArray<number>): void {
    this.audioLevels = levels;
    this.dependencies.publishAudioLevels(levels);
  }

  private publish(snapshot: VoiceInputSnapshot): void {
    this.current = snapshot;
    this.changes.notify();
  }
}

function capturesAudio(phase: VoiceInputPhase): boolean {
  return phase === "preparing" || phase === "recording";
}
