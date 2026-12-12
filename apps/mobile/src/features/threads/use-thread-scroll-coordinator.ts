import { useCallback, useRef, useState, type RefObject } from "react";
import { KeyboardController } from "react-native-keyboard-controller";
import { useKeyboardScrollToEnd } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import { useSharedValue } from "react-native-reanimated";
import { afterSubmittedRowLands } from "./thread-feed-scroll-position";

export interface SubmissionMotion {
  readonly offset: number;
  readonly remaining: number;
}

export interface SubmissionScrollSession {
  finish(options: {
    readonly messageId: string;
    readonly reduceMotion: boolean;
    readonly scope: AbortSignal;
  }): void;
  cancel(): void;
}

export function useThreadScrollCoordinator(listRef: RefObject<LegendListRef | null>) {
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef });
  const [pauseEndFollow, setPauseEndFollow] = useState(false);
  const submissionMotion = useSharedValue<SubmissionMotion | null>(null);
  const submissionIdRef = useRef(0);
  const interrupted = useRef(false);

  const interrupt = useCallback(() => {
    interrupted.current = true;
    submissionMotion.set(null);
  }, [submissionMotion]);

  const reset = useCallback(() => {
    submissionIdRef.current += 1;
    submissionMotion.set(null);
    freeze.set(false);
    setPauseEndFollow(false);
  }, [freeze, submissionMotion]);

  const scrollToEnd = useCallback(
    (animated: boolean) => {
      interrupt();
      void scrollMessageToEnd({ animated, closeKeyboard: false }).catch(() => {
        freeze.set(false);
      });
    },
    [freeze, interrupt, scrollMessageToEnd],
  );

  const beginSubmission = useCallback(
    (params: {
      readonly dismissKeyboard: boolean;
      readonly followSubmission: boolean;
    }): SubmissionScrollSession => {
      const id = ++submissionIdRef.current;
      const { dismissKeyboard, followSubmission } = params;
      interrupted.current = false;
      setPauseEndFollow(true);
      submissionMotion.set(null);
      freeze.set(dismissKeyboard);

      const isCurrent = (scope?: AbortSignal) => submissionIdRef.current === id && !scope?.aborted;
      const release = () => {
        if (isCurrent()) reset();
      };

      return {
        cancel: release,
        finish: ({ messageId, reduceMotion, scope }) => {
          afterSubmittedRowLands({
            isLaidOut: () => {
              if (!followSubmission || interrupted.current) return true;
              const state = listRef.current?.getState();
              const index = state?.indexByKey(messageId);
              return state !== undefined && index !== undefined && index >= 0 && state.sizeAtIndex(index) > 0;
            },
            nextFrame: requestAnimationFrame,
            isCurrent: () => isCurrent(scope),
            run: () => {
              const follow = followSubmission && !interrupted.current;
              if (!dismissKeyboard) {
                if (!follow) return release();
                void scrollMessageToEnd({ animated: !reduceMotion, closeKeyboard: false })
                  .catch(() => {})
                  .finally(release);
                return;
              }
              const list = listRef.current;
              if (follow && list) {
                list.cancelScroll();
                submissionMotion.set({ offset: list.getState().scroll, remaining: 1 });
              }
              const timeout = setTimeout(release, 2000);
              void KeyboardController.dismiss({ animated: !reduceMotion })
                .catch(() => {})
                .finally(() => {
                  clearTimeout(timeout);
                  requestAnimationFrame(release);
                });
            },
          });
        },
      };
    },
    [freeze, listRef, reset, scrollMessageToEnd, submissionMotion],
  );

  return { freeze, submissionMotion, pauseEndFollow, interrupt, beginSubmission, scrollToEnd, reset };
}
