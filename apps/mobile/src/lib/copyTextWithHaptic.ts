import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";

type CopyFeedback = "light-impact" | "selection";

export type CopyTextClipboardWriteError = Error & {
  readonly _tag: "CopyTextClipboardWriteError";
  readonly target: string;
};

export type CopyTextHapticFeedbackError = Error & {
  readonly _tag: "CopyTextHapticFeedbackError";
  readonly target: string;
  readonly feedback: CopyFeedback;
};

export function CopyTextClipboardWriteError(fields: {
  readonly target: string;
  readonly cause: unknown;
}): CopyTextClipboardWriteError {
  return Object.assign(
    new Error(`Failed to copy ${fields.target} to the clipboard.`, { cause: fields.cause }),
    {
      name: "CopyTextClipboardWriteError",
      _tag: "CopyTextClipboardWriteError" as const,
      target: fields.target,
    },
  );
}

export function CopyTextHapticFeedbackError(fields: {
  readonly target: string;
  readonly feedback: CopyFeedback;
  readonly cause: unknown;
}): CopyTextHapticFeedbackError {
  return Object.assign(
    new Error(
      `Failed to trigger ${fields.feedback} haptic feedback after copying ${fields.target}.`,
      { cause: fields.cause },
    ),
    {
      name: "CopyTextHapticFeedbackError",
      _tag: "CopyTextHapticFeedbackError" as const,
      target: fields.target,
      feedback: fields.feedback,
    },
  );
}

interface CopyTextWithHapticOptions {
  readonly target?: string;
  readonly feedback?: CopyFeedback;
}

export async function tryCopyTextWithHaptic(
  value: string,
  options: CopyTextWithHapticOptions = {},
): Promise<boolean> {
  const target = options.target ?? "text";
  const feedback = options.feedback ?? "light-impact";

  const clipboardWrite = (async () => {
    try {
      await Clipboard.setStringAsync(value);
      return true;
    } catch (cause) {
      const error = CopyTextClipboardWriteError({ target, cause });
      console.error(error.message, { _tag: error._tag, target, stack: error.stack });
      return false;
    }
  })();

  void (async () => {
    try {
      if (feedback === "selection") {
        await Haptics.selectionAsync();
      } else {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
    } catch (cause) {
      const error = CopyTextHapticFeedbackError({ target, feedback, cause });
      console.error(error.message, { _tag: error._tag, target, feedback, stack: error.stack });
    }
  })();

  return await clipboardWrite;
}

export function copyTextWithHaptic(value: string, options: CopyTextWithHapticOptions = {}): void {
  void tryCopyTextWithHaptic(value, options);
}
