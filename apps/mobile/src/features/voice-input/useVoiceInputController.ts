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
import type { VoiceInputState } from "./voice-types";
import { createVoiceInputTarget } from "./voiceInputSession";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly label: string;
  readonly readDraftMessage: () => string | null;
  readonly selection: ComposerEditorSelection | (() => ComposerEditorSelection);
  readonly disabled?: boolean;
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
      active.isAvailable &&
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

  const start = useCallback(() => {
    const captured = latestInput.current;
    if (!captured.ownerKey || captured.disabled) return;
    void voiceInput.start({
      ...createVoiceInputTarget(
        captured.ownerKey,
        captured.readDraftMessage,
        (text, selection) => {
          captured.onChangeDraftMessage(text);
          if (mounted.current && latestInput.current.ownerKey === captured.ownerKey) {
            latestInput.current.onChangeSelection(selection);
          }
        },
        typeof captured.selection === "function" ? captured.selection() : captured.selection,
      ),
      label: captured.label,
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
    start,
    stop: stopVoiceInput,
    cancel: cancelVoiceInput,
  };
}
