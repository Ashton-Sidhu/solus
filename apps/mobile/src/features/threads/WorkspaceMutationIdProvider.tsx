import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { type ReactNode, useCallback, useMemo, useSyncExternalStore } from "react";

import { WorkspaceMutationIdContext } from "./workspaceMutationIdContext";

interface MutationIdCell {
  stale: boolean;
  value: string | null;
}

function latestFinishedToolId(store: ConversationStore): string | null {
  const order = store.orderSnapshot();
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const item = store.item(order[index]!);
    if (item?.kind === "tool" && item.status !== "running") return JSON.stringify([item.id, null]);
  }
  return null;
}

export function WorkspaceMutationIdProvider(props: {
  readonly store: ConversationStore;
  readonly children: ReactNode;
}) {
  const { store } = props;
  const cell = useMemo<MutationIdCell>(() => ({ stale: true, value: null }), [store]);
  const subscribe = useCallback(
    (notify: () => void) =>
      store.subscribeFeed((change) => {
        if (!change.order && !change.items.some((id) => store.item(id)?.kind === "tool")) return;
        cell.stale = true;
        notify();
      }),
    [store, cell],
  );
  const workspaceMutationId = useSyncExternalStore(subscribe, () => {
    if (cell.stale) {
      cell.value = latestFinishedToolId(store);
      cell.stale = false;
    }
    return cell.value;
  });
  return (
    <WorkspaceMutationIdContext value={workspaceMutationId}>
      {props.children}
    </WorkspaceMutationIdContext>
  );
}
