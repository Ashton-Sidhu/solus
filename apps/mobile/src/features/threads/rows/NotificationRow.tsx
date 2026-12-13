import { mcpTaskWake } from "@solus/contracts/integrations/mcp-task";
import {
  BROWSER_COMPLETION_STATUS,
  browserCompletionTitle,
} from "@solus/client-core/browser-completion";
import { watchNotification } from "@solus/client-core/host-notice";
import type { NotificationRow as NotificationFeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { savedTurnItems } from "@solus-mobile/features/conversation/lib/transcript-model";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import { memo } from "react";
import { useFeedRowScope } from "./feed-row-scope";
import { MessageActivityRow } from "./message-activity-row";
import type { MessageRowEnvironment } from "./message-environment";

export const NotificationRow = memo(function NotificationRow(props: {
  readonly row: NotificationFeedRow;
  readonly env: MessageRowEnvironment;
}) {
  const scope = useFeedRowScope();
  const item = useTranscriptItem(scope.items, props.row.itemId);
  const expansionKey = `notification:${props.row.itemId}`;
  if (item?.kind === "assistant") {
    const title = browserCompletionTitle(item.text);
    if (!title) return null;
    return (
      <MessageActivityRow
        expansion={scope.feed.expansion}
        expansionKey={expansionKey}
        icon={{ ios: "safari", android: "public" }}
        iconColor={props.env.iconSubtleColor}
        label={title}
        detail={BROWSER_COMPLETION_STATUS}
        isFailed={false}
        timestamp={item.timestamp}
      />
    );
  }
  if (item?.kind !== "user") return null;
  const saved = savedTurnItems.get(item);
  const task = mcpTaskWake(item.text);
  const notification =
    (saved?.type === "user_message" && saved.notification) ||
    watchNotification(item.text, item.via) ||
    (task || item.via === "mcp-task" ? { summary: task?.label || "MCP task", outcome: task?.outcome } : null);
  if (!notification) return null;
  return (
    <MessageActivityRow
      expansion={scope.feed.expansion}
      expansionKey={expansionKey}
      icon={{ ios: "eye", android: "visibility" }}
      iconColor={props.env.iconSubtleColor}
      label={notification.summary}
      detail={item.text.trim() || null}
      isFailed={notification.outcome === "failed"}
      timestamp={item.timestamp}
    />
  );
});
