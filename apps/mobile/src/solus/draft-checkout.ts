import { isChat, NEW_CHAT_DIRECTORY } from "@solus/contracts/chat";
import { findDraftHostCheckout } from "../features/threads/new-task-project-selection";
import { projectPickerDestinations } from "./project-picker";
import { solus } from "./runtime";

export interface DraftAttachmentSource {
  hostId: string;
  sessionId: string;
}

export function draftPathOnHost(path: string, sourceHostId: string, targetHostId: string, solusProjectId?: string | null): string | undefined {
  if (isChat(path)) return NEW_CHAT_DIRECTORY;
  const container = solusProjectId ? solus.projects.containerProjectAt(sourceHostId, path) : undefined;
  if (container && container.id === solusProjectId) {
    return projectPickerDestinations(container, solus.projects.hosts())
      .find((host) => host.hostId === targetHostId && host.isReady)?.roots
      .find((root) => root.container)?.path;
  }
  return findDraftHostCheckout(
    solus.threads.folders(), { hostId: sourceHostId, path }, targetHostId,
    (checkout) => !solusProjectId || solus.projects.projectsOfFolder(targetHostId, checkout).some(({ id }) => id === solusProjectId),
  );
}

export function prepareDraftCheckout(
  source: DraftAttachmentSource,
  hostId: string,
  cwd: string,
): string {
  const original = solus.openConversation(source.hostId, source.sessionId)?.controller;
  if (!original?.mayDrive || !original.isDraftSession)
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
