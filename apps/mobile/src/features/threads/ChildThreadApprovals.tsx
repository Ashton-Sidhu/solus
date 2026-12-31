import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import type {
  ConversationMeta,
  ConversationStore,
} from "@solus-mobile/features/conversation/conversation-store";
import { useSessionStore } from "./use-session-controller";
import { PendingApprovalCard } from "./PendingApprovalCard";
import {
  displayedPermission,
  type ChildSessionRequest,
} from "./session-requests";

const selectPermission = (meta: ConversationMeta) => displayedPermission(meta.permissions);

function ChildPermission({ store, title }: { store: ConversationStore; title: string }) {
  const permission = useConversationMeta(store, selectPermission);
  if (!permission) return null;
  return (
    <PendingApprovalCard
      key={permission.questionId}
      store={store}
      permission={permission}
      childTitle={title}
    />
  );
}

function ChildApproval({ request }: { request: ChildSessionRequest }) {
  const store = useSessionStore({ environmentId: request.hostId, threadId: request.sessionId });
  return store ? <ChildPermission store={store} title={request.title} /> : null;
}

export function ChildThreadApprovals({ requests }: { requests: readonly ChildSessionRequest[] }) {
  return requests.map((request) => (
    <ChildApproval key={JSON.stringify([request.hostId, request.sessionId])} request={request} />
  ));
}
