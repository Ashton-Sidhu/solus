import { useIsFocused } from "@react-navigation/native";
import { msg, useMessages } from "gt-react-native";
import { createContext, use } from "react";

import type { copyThreadReference } from "../../lib/copyThreadReference";
import { useHardwareKeyboardCommand } from "./hardwareKeyboardCommands";

export type CopyReferenceTarget = Parameters<typeof copyThreadReference>[0] & {
  readonly description: string;
  readonly successTitle: string;
  readonly failureTitle: string;
};

const NO_COMMANDS: readonly [] = [];

type CopyReferenceKind = "page" | "pull-request" | "issue" | "file" | "folder" | "commit";

const TITLES = {
  page: { success: msg("Page URL copied"), failure: msg("Failed to copy page URL") },
  "pull-request": { success: msg("PR link copied"), failure: msg("Failed to copy PR link") },
  issue: { success: msg("Issue link copied"), failure: msg("Failed to copy issue link") },
  file: { success: msg("File path copied"), failure: msg("Failed to copy file path") },
  folder: { success: msg("Folder path copied"), failure: msg("Failed to copy folder path") },
  commit: { success: msg("Commit SHA copied"), failure: msg("Failed to copy commit SHA") },
} satisfies { [Kind in CopyReferenceKind]: { success: string; failure: string } };

export const CopyReferenceContext = createContext<(target: CopyReferenceTarget) => void>(() => {});

export function useCopyReferenceTarget(
  kind: CopyReferenceKind,
  value: string | null | undefined,
): void {
  const copyReference = use(CopyReferenceContext);
  const messages = useMessages();
  const isFocused = useIsFocused();
  useHardwareKeyboardCommand(isFocused && value ? "copyThreadReference" : NO_COMMANDS, () => {
    if (!value) return false;
    copyReference({
      value,
      description: value,
      clipboardTarget: kind,
      successTitle: messages(TITLES[kind].success),
      failureTitle: messages(TITLES[kind].failure),
    });
    return true;
  });
}
