import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import type {
  ConversationMeta,
  ConversationStore,
} from "@solus-mobile/features/conversation/conversation-store";
import { T, Var } from "gt-react-native";
import { ScrollView, View } from "react-native";
import Animated, { useAnimatedStyle, type DerivedValue } from "react-native-reanimated";
import { AppText } from "../../components/ui/AppText";
import { useSessionStore } from "./use-session-controller";
import { PendingApprovalCard } from "./PendingApprovalCard";
import {
  displayedPermission,
  useChildSessionRequests,
  type ChildSessionRequest,
} from "./session-requests";

const selectPermission = (meta: ConversationMeta) => displayedPermission(meta.permissions);

function ChildPermission({ store, title }: { store: ConversationStore; title: string }) {
  const permission = useConversationMeta(store, selectPermission);
  if (!permission) return null;
  return (
    <View className="mx-3.5 my-2 gap-2">
      <AppText className="font-t3-bold text-sm text-foreground">
        <T>
          Approval from <Var>{title}</Var>
        </T>
      </AppText>
      <PendingApprovalCard key={permission.questionId} store={store} permission={permission} />
    </View>
  );
}

function ChildApproval({ request }: { request: ChildSessionRequest }) {
  const store = useSessionStore({ environmentId: request.hostId, threadId: request.sessionId });
  return store ? <ChildPermission store={store} title={request.title} /> : null;
}

export function ChildThreadApprovals({
  hostId,
  sessionId,
  maxHeight,
}: {
  hostId: string;
  sessionId: string;
  maxHeight: DerivedValue<number>;
}) {
  const requests = useChildSessionRequests(hostId, sessionId);
  const heightStyle = useAnimatedStyle(() => ({ maxHeight: Math.min(320, maxHeight.value / 2) }));
  if (!requests.some((request) => request.hasPermission)) return null;
  return (
    <Animated.View style={heightStyle} className="overflow-hidden">
      <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled style={{ flexShrink: 1 }}>
        {requests.map((request) =>
          request.hasPermission ? (
            <ChildApproval key={JSON.stringify([request.hostId, request.sessionId])} request={request} />
          ) : null,
        )}
      </ScrollView>
    </Animated.View>
  );
}
