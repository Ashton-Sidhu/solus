import { useEffect, useMemo, useState } from "react";
import { useIsFocused } from "@react-navigation/native";
import type { HostApi } from "@solus/client-core/host-api";
import { mcpAppLiveCall, mcpAppLiveFor } from "@solus/client-core/mcp-app-live";
import { mcpAppLiveToolName, type McpAppCancelReason, type McpAppLiveDocument } from "@solus/contracts/mcp-apps";

import { useListened } from "../../app/app-context";
import { conversationIdOf, type ConversationStore } from "../conversation/conversation-store";
import type { TranscriptItem } from "../conversation/lib/transcript-model";
import { McpAppCard } from "./ThreadMcpApp";
import { useSavedMcpApp } from "./use-saved-mcp-app";

export function ThreadMcpLiveApp(props: { readonly store: ConversationStore; readonly api: HostApi; readonly tool: Extract<TranscriptItem, { kind: "tool" }> }) {
  const { store, api, tool } = props;
  const sessionId = conversationIdOf(store);
  const live = useMemo(() => mcpAppLiveFor(api), [api]);
  const [toolUseId] = useState(() => (tool.status === "running" ? tool.toolId : undefined));
  const toolName = mcpAppLiveToolName(tool.toolName);
  const [liveDocument, setLiveDocument] = useState<McpAppLiveDocument | null>(null);
  const [cancelled, setCancelled] = useState<McpAppCancelReason | null>(null);
  const [activityId, setActivityId] = useState<string | null>(null);
  const [isClosed, setIsClosed] = useState(() => !!toolUseId && store.closedMcpApps.has(toolUseId));
  const status = useListened(store.meta, store.metaSnapshotOf).status;
  const isFocused = useIsFocused();

  useEffect(() => {
    if (!toolUseId || !toolName) return;
    let isCurrent = true;
    void live.document({ sessionId, toolName }).then((document) => {
      if (isCurrent) setLiveDocument(document);
    });
    return () => {
      isCurrent = false;
    };
  }, [live, sessionId, toolName, toolUseId]);

  useEffect(() => {
    if (!toolUseId || !liveDocument || cancelled) return;
    return live.hold(sessionId, toolUseId, (id) => {
      setActivityId((current) => {
        if (current) return current;
        const height = store.mcpAppHeights.get(toolUseId);
        if (height) store.mcpAppHeights.set(id, height);
        return id;
      });
    });
  }, [live, sessionId, toolUseId, liveDocument, cancelled, store]);

  const request = useMemo(() => ({ sessionId, activityId: activityId ?? "" }), [sessionId, activityId]);
  const { app: saved } = useSavedMcpApp(api, activityId ? request : null);

  const call = useMemo(() => mcpAppLiveCall(tool, status === "interrupted", isFocused), [tool, status, isFocused]);
  if (!toolUseId || !liveDocument || cancelled) return null;
  return (
    <McpAppCard
      store={store}
      api={api}
      request={request}
      title={liveDocument.title}
      document={liveDocument}
      closedKeys={activityId ? [toolUseId, activityId] : [toolUseId]}
      isClosed={isClosed}
      onClosedChange={setIsClosed}
      call={call}
      savedCall={saved.phase === "ready" ? saved.snapshot : undefined}
      onCancelled={setCancelled}
    />
  );
}
