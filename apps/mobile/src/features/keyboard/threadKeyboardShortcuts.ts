import type { SessionListItem } from "@solus-mobile/features/sessions/session-list-layout";

import {
  SESSION_JUMP_COMMANDS,
  useHardwareKeyboardCommand,
  type HardwareKeyboardCommand,
} from "./hardwareKeyboardCommands";

export function threadJumpIndex(command: HardwareKeyboardCommand) {
  return SESSION_JUMP_COMMANDS.findIndex((candidate) => candidate === command);
}

export function threadJumpTarget(items: readonly SessionListItem[], command: HardwareKeyboardCommand) {
  let index = threadJumpIndex(command);
  if (index < 0) return null;
  for (const item of items) {
    if (item.kind !== "session" && item.kind !== "pending") continue;
    if (index-- === 0) return item;
  }
  return null;
}

export function useThreadJumpShortcuts(
  readItems: () => readonly SessionListItem[],
  onSelectSession: (key: string) => void,
  onSelectPendingTask: (pendingKey: string) => void,
) {
  const jumpToThread = (command: HardwareKeyboardCommand) => {
    const target = threadJumpTarget(readItems(), command);
    if (target?.kind === "session") onSelectSession(target.key);
    if (target?.kind === "pending") onSelectPendingTask(target.pendingKey);
    return true;
  };
  useHardwareKeyboardCommand(SESSION_JUMP_COMMANDS, jumpToThread);
}
