import { useCallback, useRef, useState, type RefObject } from "react";
import { KeyboardController } from "react-native-keyboard-controller";
import { useKeyboardScrollToEnd } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import { useSharedValue } from "react-native-reanimated";
import { afterSubmittedRowLands } from "./thread-feed-scroll-position";

export type ThreadScrollMode = "opening" | "idle" | "submitting";

export interface SubmissionScrollSession {
  finish(options: {
    readonly contentBaseline: number;
    readonly reduceMotion: boolean;
    readonly scope: AbortSignal;
  }): void;
  cancel(): void;
}

export function useThreadScrollCoordinator(options: {
  readonly listRef: RefObject<LegendListRef | null>;
  readonly initialMode: "opening" | "idle";
}) {
  const { listRef, initialMode } = options;
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef });
  const [mode, setModeState] = useState<ThreadScrollMode>(initialMode);
  const modeValue = useSharedValue<ThreadScrollMode>(initialMode);
  const submissionIdRef = useRef(0);

  const setMode = useCallback(
    (next: ThreadScrollMode) => {
      modeValue.set(next);
      setModeState((current) => (current === next ? current : next));
    },
    [modeValue],
  );

  const markOpeningLanded = useCallback(() => {
    setModeState((current) => {
      if (current !== "opening") return current;
      modeValue.set("idle");
      return "idle";
    });
  }, [modeValue]);

  const reset = useCallback(
    (nextMode: "opening" | "idle") => {
      submissionIdRef.current += 1;
      freeze.set(false);
      setMode(nextMode);
    },
    [freeze, setMode],
  );

  const scrollToEnd = useCallback(
    (animated: boolean) => {
      void scrollMessageToEnd({ animated, closeKeyboard: false }).catch(() => {
        freeze.set(false);
      });
    },
    [freeze, scrollMessageToEnd],
  );

  const beginSubmission = useCallback(
    (params: {
      readonly dismissKeyboard: boolean;
      readonly followSubmission: boolean;
    }): SubmissionScrollSession => {
      const id = ++submissionIdRef.current;
      const { dismissKeyboard, followSubmission } = params;
      const active = dismissKeyboard || followSubmission;
      if (active) {
        setMode("submitting");
        if (dismissKeyboard) {
          freeze.set(true);
        }
      }
      const isCurrentSubmission = (scope?: AbortSignal) =>
        submissionIdRef.current === id && !scope?.aborted;

      const release = (scope?: AbortSignal) => {
        if (!isCurrentSubmission(scope)) return;
        freeze.set(false);
        setMode("idle");
      };

      return {
        cancel: () => {
          if (!active) return;
          release();
        },
        finish: ({ contentBaseline, reduceMotion, scope }) => {
          if (!active) return;
          if (!isCurrentSubmission(scope)) return;
          afterSubmittedRowLands({
            isLaidOut: () => {
              const contentLength = listRef.current?.getState().contentLength;
              return contentLength !== undefined && contentLength > contentBaseline;
            },
            nextFrame: requestAnimationFrame,
            isCurrent: () => isCurrentSubmission(scope),
            run: () => {
              if (followSubmission) {
                void scrollMessageToEnd({
                  animated: !reduceMotion,
                  closeKeyboard: dismissKeyboard,
                })
                  .catch(() => {
                    if (isCurrentSubmission(scope)) freeze.set(false);
                  })
                  .finally(() => {
                    if (isCurrentSubmission(scope)) setMode("idle");
                  });
                return;
              }
              void KeyboardController.dismiss()
                .catch(() => {})
                .finally(() => {
                  release(scope);
                });
            },
          });
        },
      };
    },
    [freeze, listRef, scrollMessageToEnd, setMode],
  );

  return {
    mode,
    modeValue,
    freeze,
    pauseEndFollow: mode === "submitting",
    markOpeningLanded,
    beginSubmission,
    scrollToEnd,
    reset,
  };
}
