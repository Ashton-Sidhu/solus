import { useCallback, useEffect, useMemo } from "react";

import { useListened } from "../../app/app-context";
import { conversationIdOf, type ConversationStore } from "../conversation/conversation-store";
import { useHostApi } from "../hosts/use-host-api";
import { McpAppCard } from "./ThreadMcpApp";
import { useSavedMcpApp } from "./use-saved-mcp-app";

export function ThreadMcpPipDock({ store, isKeyboardVisible }: { readonly store: ConversationStore; readonly isKeyboardVisible: boolean }) {
  const api = useHostApi(store.controller.hostId);
  const readPip = useCallback(() => store.mcpAppPip, [store]);
  const pip = useListened(store.mcpAppPipChanges, readPip);
  const sessionId = conversationIdOf(store);
  const request = useMemo(() => (pip ? { sessionId, activityId: pip.activityId } : null), [pip, sessionId]);
  const { app: saved } = useSavedMcpApp(api, request);
  const closedKeys = useMemo(() => (request ? [request.activityId] : []), [request]);
  const onClosedChange = useCallback((isClosed: boolean) => {
    if (isClosed) store.setMcpAppPip(null);
  }, [store]);

  useEffect(() => {
    if (saved.phase === "error") store.setMcpAppPip(null);
  }, [saved.phase, store]);

  if (!api || !pip || !request || saved.phase !== "ready") return null;
  return (
    <McpAppCard
      key={request.activityId}
      store={store}
      api={api}
      request={request}
      title={pip.title}
      document={saved.snapshot}
      closedKeys={closedKeys}
      isClosed={false}
      onClosedChange={onClosedChange}
      docked
      isFolded={isKeyboardVisible}
    />
  );
}
