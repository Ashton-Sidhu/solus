import { msg } from "gt-react-native";
import { useCallback, useRef, useSyncExternalStore } from "react";

import { m, type MessageResolver } from "../../i18n/messages";
import { deriveThreadTitleFromPrompt } from "../../lib/projectThreadStartTurn";
import {
  type ComposerDraft,
  composerDrafts,
  isNewTaskDraftKey,
  useComposerDraftField,
  useComposerDraftKeys,
} from "../threads/composer-drafts";

export interface PendingDraftTask {
  readonly key: string;
  readonly hostId: string;
  readonly folderPath: string;
  readonly createdAt: string;
  readonly draftKey: string;
}

type DraftContent = Pick<ComposerDraft, "text" | "attachments">;

function hasUserContent(draft: DraftContent): boolean {
  return draft.text.trim().length > 0 || draft.attachments.length > 0;
}

export function pendingDraftTitle(draft: DraftContent, resolve: MessageResolver = m): string {
  if (draft.text.trim().length > 0) return deriveThreadTitleFromPrompt(draft.text);
  return resolve(
    msg("{count, plural, one {{count} attachment} other {{count} attachments}}", {
      count: draft.attachments.length,
    }),
  );
}

export function readPendingDraftTitle(task: PendingDraftTask, resolve: MessageResolver = m): string {
  return pendingDraftTitle(composerDrafts.draft(task.draftKey), resolve);
}

export function pendingDraftTasksOf(
  drafts: ReadonlyArray<readonly [string, ComposerDraft]>,
): PendingDraftTask[] {
  const tasks: PendingDraftTask[] = [];
  for (const [draftKey, draft] of drafts) {
    if (!isNewTaskDraftKey(draftKey) || !draft.project || !hasUserContent(draft)) continue;
    tasks.push({
      key: `draft-task:${draftKey}`,
      hostId: String(draft.project.environmentId),
      folderPath: String(draft.project.projectId),
      createdAt: draft.project.createdAt,
      draftKey,
    });
  }
  return tasks.sort(
    (left, right) =>
      right.createdAt.localeCompare(left.createdAt) || left.key.localeCompare(right.key),
  );
}

function sameTasks(a: readonly PendingDraftTask[], b: readonly PendingDraftTask[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (task, index) =>
        task.key === b[index]!.key &&
        task.hostId === b[index]!.hostId &&
        task.folderPath === b[index]!.folderPath &&
        task.createdAt === b[index]!.createdAt,
    )
  );
}

const NO_TASKS: readonly PendingDraftTask[] = [];

export function usePendingDraftTasks(): readonly PendingDraftTask[] {
  const keys = useComposerDraftKeys(isNewTaskDraftKey);
  const held = useRef(NO_TASKS);
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = keys.flatMap((key) => [
        composerDrafts.subscribe(key, "project", listener),
        composerDrafts.subscribe(key, "text", listener),
        composerDrafts.subscribe(key, "attachments", listener),
      ]);
      return () => {
        for (const stop of stops) stop();
      };
    },
    [keys],
  );
  const read = () => {
    const next = pendingDraftTasksOf(keys.map((key) => [key, composerDrafts.draft(key)] as const));
    if (sameTasks(next, held.current)) return held.current;
    held.current = next.length === 0 ? NO_TASKS : next;
    return held.current;
  };
  return useSyncExternalStore(subscribe, read, read);
}

export function usePendingDraftTitle(draftKey: string, resolve: MessageResolver = m): string {
  const text = useComposerDraftField(draftKey, "text");
  const attachments = useComposerDraftField(draftKey, "attachments");
  return pendingDraftTitle({ text, attachments }, resolve);
}
