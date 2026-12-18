import { useListened } from "@solus-mobile/app/app-context";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { useCallback } from "react";

import { parseScopedThreadKey } from "../../lib/scopedEntities";
import { solus } from "../../runtime";

export function sessionKeyOf(openScopedKey: string | null): string | null {
  if (openScopedKey === null) return null;
  const ref = parseScopedThreadKey(openScopedKey);
  if (ref === null) return openScopedKey;
  return threadKey(String(ref.environmentId), String(ref.threadId));
}

export function listedRowKeyOf(openScopedKey: string | null): string | null {
  const key = sessionKeyOf(openScopedKey);
  return key === null ? null : solus.sessionList.sessionGroups.rootOf(key);
}

export function useSelectedRowKey(openScopedKey: string | null): string | null {
  const read = useCallback(() => listedRowKeyOf(openScopedKey), [openScopedKey]);
  return useListened(solus.sessionList.changes, read);
}
