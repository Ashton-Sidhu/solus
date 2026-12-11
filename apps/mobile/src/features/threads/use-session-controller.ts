import type { SessionFolder } from "@solus/contracts/projects";
import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationMeta, ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useSessionStore as useStoreOf } from "@solus-mobile/features/conversation/use-session-store";
import { Listeners } from "@solus-mobile/lib/listeners";
import { useSyncExternalStore } from "react";
import { solus } from "../../runtime";
import { composerOtherFolders } from "./composer-folders";

export function useSessionStore(params: { environmentId: string; threadId: string }): ConversationStore | null {
  return useStoreOf(solus, params.environmentId, params.threadId);
}

export function useSessionController(params: { environmentId: string; threadId: string }) {
  return useSessionStore(params)?.controller;
}

const NO_FOLDERS: readonly SessionFolder[] = Object.freeze([]);
const quiet = new Listeners();
const selectFolders = (meta: ConversationMeta) => meta.sessionFolders;

export function useSessionFolders(params: {
  environmentId: string | null;
  threadId: string | null;
}): readonly SessionFolder[] {
  const store = useStoreOf(solus, params.environmentId, params.threadId);
  return useSyncExternalStore(
    store?.meta.subscribe ?? quiet.subscribe,
    () => (store ? selectFolders(store.metaSnapshotOf()) : NO_FOLDERS),
  );
}

export function useSearchFolders(params: {
  environmentId: string | null;
  threadId: string | null;
  isDraft: boolean;
}): string {
  const store = useStoreOf(solus, params.environmentId, params.threadId);
  const meta = useSyncExternalStore(store?.meta.subscribe ?? quiet.subscribe, () => store?.metaSnapshotOf() ?? null);
  return useListened(solus.projects.changes, () => {
    if (!meta) return "";
    const solusProjectId = params.isDraft ? meta.run.projectId : null;
    return composerOtherFolders({
      isDraft: params.isDraft,
      sessionFolders: meta.sessionFolders,
      draftProject: solusProjectId ? solus.projects.membersOf(solusProjectId) : [],
      hostId: params.environmentId,
    }).join("\0");
  });
}
