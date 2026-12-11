import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationMeta, ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { useEffect } from "react";
import { awayHostCard, type AwayHostCardModel } from "./awayHostCardContent";
import { solus } from "../../runtime";

const selectShowsHostConversation = (meta: ConversationMeta) => meta.showsHostConversation;
const selectCloudRead = (meta: ConversationMeta) => meta.cloudRead;

export function useAwayHostCard(input: {
  readonly store: ConversationStore;
  readonly hostId: string;
  readonly hostLabel: string;
  readonly hasContent: boolean;
  readonly onOpenConnectionEditor: () => void;
}): AwayHostCardModel | null {
  const { store, hostId, hostLabel } = input;
  const controller = store.controller;
  const sessionId = controller.run.sessionId;
  const readiness = useListened(solus.connections.changes, () => solus.connections.readiness(hostId));
  const hostOs = useListened(solus.registry.changes, () => solus.registry.host(hostId)?.os ?? null);
  const cloudConnectionId = useListened(solus.cloudSessions.changes, () => solus.cloudSessions.connectionId);
  const hasNewerRows = useListened(solus.cloudHistory.changes, () => solus.cloudHistory.hasNewerRows(sessionId));
  const showsHostConversation = useConversationMeta(store, selectShowsHostConversation);
  const cloudRead = useConversationMeta(store, selectCloudRead);
  const isShown = readiness.away && controller.target.record !== undefined && !input.hasContent &&
    !showsHostConversation;
  const isSignedIn = cloudConnectionId !== null;

  const readsCloud = isShown && isSignedIn;
  useEffect(() => {
    if (readsCloud && controller.cloudRead.kind !== "loading" && controller.cloudRead.kind !== "ready")
      void controller.readCloudHistory();
  }, [readsCloud, cloudConnectionId, controller]);

  const content = isShown
    ? awayHostCard({
        hostLabel,
        hostOs,
        readiness,
        isSignedIn,
        cloudRead,
        hasNewerRows,
        messageCount: controller.model.order.length,
      })
    : null;
  if (!content) return null;
  return {
    content,
    onHostAction: () => {
      if (content.host.action?.kind === "retry") solus.connections.retry(hostId);
      else input.onOpenConnectionEditor();
    },
    onCloudAction: () => {
      if (content.cloud?.action?.kind === "sign-in")
        void solus.account.startSignIn().then(() => controller.readCloudHistory());
      else void controller.readCloudHistory();
    },
  };
}
