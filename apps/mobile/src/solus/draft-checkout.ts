import { isChat, NEW_CHAT_DIRECTORY } from "@solus/contracts/chat";
import { findDraftHostCheckout } from "../features/threads/new-task-project-selection";
import { codebasePickerDestinations } from "./codebase-picker";
import { solus } from "./runtime";

export interface DraftAttachmentSource {
  hostId: string;
  sessionId: string;
}

export function draftPathOnHost(path: string, sourceHostId: string, targetHostId: string, codebaseId?: string | null): string | undefined {
  if (isChat(path)) return NEW_CHAT_DIRECTORY;
  const container = codebaseId ? solus.codebases.containerCodebaseAt(sourceHostId, path) : undefined;
  if (container && container.id === codebaseId) {
    return codebasePickerDestinations(container, solus.codebases.hosts())
      .find((host) => host.hostId === targetHostId && host.isReady)?.roots
      .find((root) => root.container)?.path;
  }
  return findDraftHostCheckout(
    solus.threads.projects(), { hostId: sourceHostId, path }, targetHostId,
    (checkout) => !codebaseId || solus.codebases.codebasesOfFolder(targetHostId, checkout).some(({ id }) => id === codebaseId),
  );
}

/** Prepare the destination before changing the route. Cancelling the picker keeps the original draft. */
export function prepareDraftCheckout(
  source: DraftAttachmentSource,
  hostId: string,
  cwd: string,
): string {
  const original = solus.openConversation(source.hostId, source.sessionId)?.controller;
  if (!original?.mayDrive || !original.canRoute)
    throw new Error("The original draft is no longer available.");
  const files = original.filesForDraftCheckout(hostId);
  if (!solus.connections.may(hostId, "host.use")) throw new Error("This host is unavailable.");
  const sessionId = solus.newSessionId();
  const store = solus.conversation(hostId, {
    newSession: {
      sessionId,
      provider: original.run.provider,
      workingDirectory: cwd,
      attachments: files.uploaded,
    },
  });
  if (!store) throw new Error("Connect to this host and try again.");
  void store.controller.attach(files.picked);
  return sessionId;
}
