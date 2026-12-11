import type { SessionListLayoutDeps } from "@solus-mobile/features/sessions/session-list-layout";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { activeSortKey } from "@solus-mobile/lib/client/state/threadSort";

import { parseScopedThreadKey } from "../../lib/scopedEntities";
import { solus } from "../../runtime";
import { createSessionSearchRank } from "./threadListV2";

export const sessionListDeps: SessionListLayoutDeps = {
  activeSortKey,
  rankSearch: createSessionSearchRank(solus.sessionList.row),
  isKnownHost: (hostId) => solus.registry.host(hostId) !== undefined,
};

let heldQueued: { readonly scoped: ReadonlySet<string>; readonly rowKeys: ReadonlySet<string> } = {
  scoped: new Set(),
  rowKeys: new Set(),
};

export function queuedRowKeys(scopedKeys: ReadonlySet<string>): ReadonlySet<string> {
  if (scopedKeys === heldQueued.scoped) return heldQueued.rowKeys;
  const rowKeys = new Set<string>();
  for (const scopedKey of scopedKeys) {
    const ref = parseScopedThreadKey(scopedKey);
    if (ref) rowKeys.add(threadKey(ref.environmentId, ref.threadId));
  }
  const held = heldQueued.rowKeys;
  heldQueued = {
    scoped: scopedKeys,
    rowKeys: rowKeys.size === held.size && [...rowKeys].every((key) => held.has(key)) ? held : rowKeys,
  };
  return heldQueued.rowKeys;
}
