import { useFocusEffect } from "@react-navigation/native";
import { useListened } from "@solus-mobile/app/app-context";
import { useCallback, useEffect, useRef } from "react";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import {
  cancelVoiceInput,
  stopVoiceInput,
  voiceAudioLevels,
  voiceInput,
} from "./VoiceInputProvider";
import { voiceInputBlocksSubmission } from "./voice-controller";
import type { AttachRecording, VoiceInputState } from "./voice-types";
import { createVoiceInputTarget } from "./voiceInputSession";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly attachRecording?: AttachRecording;
  readonly label: string;
  readonly readDraftMessage: () => string | null;
  readonly selection: ComposerEditorSelection | { read: () => ComposerEditorSelection };
  readonly disabled?: boolean;
  readonly readResetGeneration?: () => number;
  readonly flushDraft?: () => Promise<void> | undefined;
  readonly hidden?: boolean;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
}) {
  const ownerKey = input.ownerKey;
  const state = useListened(voiceInput.changes, () =>
    voiceInput.snapshot.ownerKey === ownerKey ? voiceInput.snapshot.state : IDLE_STATE,
  );
  const elapsedSeconds = useListened(voiceInput.changes, () =>
    voiceInput.snapshot.ownerKey === ownerKey ? voiceInput.snapshot.elapsedSeconds : 0,
  );
  const isAvailable = useListened(voiceInput.changes, () => {
    const active = voiceInput.snapshot;
    return (
      (active.isAvailable || !!input.attachRecording) &&
      (!voiceInputBlocksSubmission(active.state) || active.ownerKey === ownerKey)
    );
  });
  const latestInput = useRef(input);
  // oxlint-disable-next-line react/refs -- Transcription finishes asynchronously and must reach the composer's current selection setter, not the one captured at start.
  latestInput.current = input;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!ownerKey || input.hidden) return;
      voiceInput.setOwnerFocused(ownerKey, true);
      return () => voiceInput.setOwnerFocused(ownerKey, false);
    }, [input.hidden, ownerKey]),
  );

  useEffect(() => {
    if (state.phase === "preparing" && state.rawAudio && !input.attachRecording) {
      voiceInput.cancel(ownerKey);
    }
  }, [input.attachRecording, ownerKey, state]);

  const start = useCallback(() => {
    const captured = latestInput.current;
    if (!captured.ownerKey || captured.disabled || captured.hidden) return;
    const generation = captured.readResetGeneration?.();
    const ownsDraft = () => mounted.current && latestInput.current.ownerKey === captured.ownerKey;
    void voiceInput.start({
      ...createVoiceInputTarget(
        captured.ownerKey,
        () => captured.readResetGeneration?.() === generation ? captured.readDraftMessage() : null,
        (text, selection) => {
          captured.onChangeDraftMessage(text);
          if (ownsDraft()) latestInput.current.onChangeSelection(selection);
          else if ("read" in captured.selection) captured.onChangeSelection(selection);
        },
        captured.selection,
      ),
      label: captured.label,
      flushDraft: () => ownsDraft() ? latestInput.current.flushDraft?.() : undefined,
      attachRecording: captured.attachRecording,
    });
  }, []);
  const isBusy = voiceInputBlocksSubmission(state);
  return {
    isAvailable,
    state,
    audioLevels: voiceAudioLevels,
    elapsedSeconds,
    isBusy,
    freezesEditor: isBusy,
    blocksSubmission: isBusy,
    finishForSend: () => ownerKey ? voiceInput.finishForSend(ownerKey) : Promise.resolve(false),
    start,
    stop: stopVoiceInput,
    cancel: cancelVoiceInput,
  };
}
