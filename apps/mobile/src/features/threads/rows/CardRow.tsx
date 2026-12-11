import type { ItemRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { ThreadMcpApp } from "@solus-mobile/features/threads/ThreadMcpApp";
import { memo } from "react";
import { ConversationCard } from "../ConversationCard";
import { useFeedRowScope } from "./feed-row-scope";
import type { MessageRowEnvironment } from "./message-environment";

export const CardRow = memo(function CardRow(props: {
  readonly row: ItemRow;
  readonly env: MessageRowEnvironment;
}) {
  const { store } = useFeedRowScope();
  if (!store) return null;
  return props.row.kind === "live-app" ? (
    <ThreadMcpApp store={store} id={props.row.itemId} />
  ) : (
    <ConversationCard store={store} id={props.row.itemId} />
  );
});
