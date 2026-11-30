import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import type { SessionFolder } from "@solus/contracts/codebases";
import { useListened } from "@solus-mobile/app/app-context";
import { solus } from "./runtime";
import { composerOtherFolders } from "./composer-folders";
import { sessionDetailAtom } from "./session-detail";

export function useSessionStore(params: { environmentId: string; threadId: string }) {
  useListened(solus.account.changes, solus.sessionCache.scope);
  return useAtomValue(sessionDetailAtom(params.environmentId, params.threadId));
}

export function useSessionController(params: { environmentId: string; threadId: string }) {
  return useSessionStore(params)?.controller;
}

const NO_FOLDERS: readonly SessionFolder[] = Object.freeze([]);
const noStore = () => () => {};
const noSessionDetail = Atom.make(null);

/** The folders that the session works in besides its working directory, as its host last gave them. */
export function useSessionFolders(params: {
  environmentId: string | null;
  threadId: string | null;
}): readonly SessionFolder[] {
  const store = useAtomValue(
    params.environmentId && params.threadId
      ? sessionDetailAtom(params.environmentId, params.threadId)
      : noSessionDetail,
  );
  return useSyncExternalStore(
    store?.meta.subscribe ?? noStore,
    () => store?.metaSnapshotOf().sessionFolders ?? NO_FOLDERS,
  );
}

/**
 * The folders that the composer's `@` search and the Files search read besides
 * the working directory (`composerOtherFolders`), joined by `\0`: the answer stays equal
 * until a folder changes, so a new array does not restart the debounce.
 */
export function useSearchFolders(params: {
  environmentId: string | null;
  threadId: string | null;
  isDraft: boolean;
}): string {
  const store = useAtomValue(
    params.environmentId && params.threadId
      ? sessionDetailAtom(params.environmentId, params.threadId)
      : noSessionDetail,
  );
  const meta = useSyncExternalStore(store?.meta.subscribe ?? noStore, () => store?.metaSnapshotOf() ?? null);
  return useListened(solus.codebases.changes, () => {
    if (!meta) return "";
    const codebaseId = params.isDraft ? meta.run.codebaseId : null;
    return composerOtherFolders({
      isDraft: params.isDraft,
      sessionFolders: meta.sessionFolders,
      draftCodebase: codebaseId ? solus.codebases.membersOf(codebaseId) : [],
      hostId: params.environmentId,
    }).join("\0");
  });
}
