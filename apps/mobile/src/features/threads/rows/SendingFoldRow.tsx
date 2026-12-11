import type { ConversationMeta } from "@solus-mobile/features/conversation/conversation-store";
import type { SendingFoldRow as SendingFoldFeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { msg, useMessages } from "gt-react-native";
import { memo } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { useFeedRowScope } from "./feed-row-scope";
import type { WorkRowEnvironment } from "./work-environment";
import { foldMinHeight, WorkFoldTimer } from "./work-fold";
import { useOptionalConversationMeta } from "./work-meta";

const selectPendingText = (meta: ConversationMeta) => meta.pendingText;

export const SendingFoldRow = memo(function SendingFoldRow(props: {
  readonly row: SendingFoldFeedRow;
  readonly env: WorkRowEnvironment;
}) {
  const { row, env } = props;
  const messages = useMessages();
  const scope = useFeedRowScope();
  const pending = useOptionalConversationMeta(scope.store, selectPendingText, null);
  const sentAtMs = pending?.messageId === row.promptId ? Date.parse(pending.createdAt) : NaN;
  return (
    <View className="mb-1 flex-row items-center border-b border-border-subtle px-2">
      {Number.isFinite(sentAtMs) ? (
        <WorkFoldTimer hostId={scope.hostId} startedAtMs={sentAtMs} rowSizing={env.rowSizing} />
      ) : (
        <View
          className="min-h-11 min-w-0 flex-1 flex-row items-center"
          style={{ minHeight: foldMinHeight(env.rowSizing) }}
        >
          <Text
            key={env.rowSizing.textSizeKey}
            numberOfLines={1}
            className="shrink font-t3-medium text-sm text-foreground-muted"
          >
            {messages(msg("Pending", { $context: "message not yet sent" }))}
          </Text>
        </View>
      )}
    </View>
  );
});
