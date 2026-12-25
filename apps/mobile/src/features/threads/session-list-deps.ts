import type { SessionListLayoutDeps } from "@solus-mobile/features/sessions/session-list-layout";
import { activeSortKey } from "@solus-mobile/lib/client/state/threadSort";

import { solus } from "../../runtime";
import { createSessionSearchRank } from "./threadListV2";

export const sessionListDeps: SessionListLayoutDeps = {
  activeSortKey,
  rankSearch: createSessionSearchRank(solus.sessionList.row),
  isKnownHost: (hostId) => solus.registry.host(hostId) !== undefined,
};

