import { useListened } from "@solus-mobile/app/app-context";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { useCallback } from "react";

import { parseScopedThreadKey } from "../../lib/scopedEntities";
import { solus } from "../../runtime";

const MAX_DEPTH = 16;

export function listedRowKeyOf(openScopedKey: string | null): string | null {
  if (openScopedKey === null) return null;
  const ref = parseScopedThreadKey(openScopedKey);
  if (ref === null) return openScopedKey;
  const hostId = String(ref.environmentId);
  let key = threadKey(hostId, String(ref.threadId));
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    const parentId = solus.sessionList.row(key)?.record.parentSessionId;
    if (!parentId) return key;
    key = threadKey(hostId, parentId);
  }
  return key;
}

export function useSelectedRowKey(openScopedKey: string | null): string | null {
  const read = useCallback(() => listedRowKeyOf(openScopedKey), [openScopedKey]);
  return useListened(solus.sessionList.changes, read);
}
