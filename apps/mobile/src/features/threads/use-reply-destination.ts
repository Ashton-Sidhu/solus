import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import {
  SessionListLayout,
  type SessionListItem,
} from "@solus-mobile/features/sessions/session-list-layout";

import { uuidv4 } from "../../lib/uuid";
import { solus } from "../../runtime";
import { sessionOrder } from "./session-order";
import { useHomeListOptions } from "../home/home-list-options";
import { readListFolderScope } from "../home/list-folder-filter";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { queuedRowKeys, sessionListDeps } from "./session-list-deps";
import { THREAD_LIST_V2_SETTLED_INITIAL_COUNT } from "./threadListV2";
import { useThreadListV2ShelfPreferences } from "./use-thread-list-v2-shelf-preferences";

const NO_KEYS: readonly string[] = [];

function cardKeys(items: readonly SessionListItem[]): string[] {
  return items.flatMap((item) => (item.kind === "session" && item.variant === "card" ? [item.key] : []));
}

export function useReplyDestination() {
  const selectDetail = useSelectWorkspaceDetail();
  const { displayed, readOptions } = useHomeListOptions();
  const { workingShelfEnabled, workingShelfExpanded } = useThreadListV2ShelfPreferences();
  return (source: { readonly environmentId: string; readonly id: string; readonly projectId: string }) => {
    const sourceKey = threadKey(source.environmentId, source.id);
    const readKeys = () => {
      const shown = displayed?.sidebar?.visible ? displayed.sidebar : (displayed?.home ?? displayed?.sidebar);
      if (shown) return cardKeys(shown.readItems());
      const { selectedHostId, selectedFolderKey } = readOptions();
      const hostId = selectedHostId !== null && solus.registry.host(selectedHostId) ? selectedHostId : null;
      const scope = readListFolderScope(hostId, selectedFolderKey);
      const answer = new SessionListLayout(solus.sessionList, sessionListDeps).answer({
        hostId,
        folders: scope?.folders ?? null,
        searchQuery: "",
        matchedKeys: null,
        settledLimit: THREAD_LIST_V2_SETTLED_INITIAL_COUNT,
        pendingOrder: sessionOrder.pendingOrder(),
        isWorkingShelfEnabled: workingShelfEnabled,
        isWorkingShelfExpanded: workingShelfExpanded,
        isSnoozedShelfExpanded: false,
        isSettledShelfExpanded: false,
        selectedKey: sourceKey,
        selectedPendingKey: null,
        queuedKeys: queuedRowKeys(new Set()),
        pendingKeys: NO_KEYS,
      });
      return cardKeys(answer.items);
    };
    const keys = readKeys();
    const index = keys.indexOf(sourceKey);
    const successors = index < 0 ? [] : keys.slice(index + 1);
    return () => {
      const eligible = new Set(readKeys());
      for (const key of successors) {
        const next = eligible.has(key) ? solus.sessionList.row(key) : undefined;
        if (next) {
          selectDetail({ name: "Thread", params: { environmentId: next.hostId, threadId: next.sessionId } });
          return;
        }
      }
      selectDetail({
        name: "Thread",
        params: {
          draft: { requestId: uuidv4(), environmentId: source.environmentId, projectId: source.projectId },
        },
      });
    };
  };
}
