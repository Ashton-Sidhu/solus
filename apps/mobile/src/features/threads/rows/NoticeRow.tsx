import type { ItemRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import { msg, useMessages } from "gt-react-native";
import { memo } from "react";
import { useFeedRowScope } from "./feed-row-scope";
import { MessageActivityRow } from "./message-activity-row";
import type { MessageRowEnvironment } from "./message-environment";

export const NoticeRow = memo(function NoticeRow(props: {
  readonly row: ItemRow;
  readonly env: MessageRowEnvironment;
}) {
  const m = useMessages();
  const scope = useFeedRowScope();
  const item = useTranscriptItem(scope.items, props.row.itemId);
  const expansionKey = `notice:${props.row.itemId}`;
  if (item?.kind === "fork") {
    return (
      <MessageActivityRow
        expansion={scope.feed.expansion}
        expansionKey={expansionKey}
        icon={{ ios: "bolt", android: "bolt" }}
        iconColor={props.env.iconSubtleColor}
        label={m(msg("Forked from conversation"))}
        detail={null}
        isFailed={false}
        timestamp={item.activity.at}
      />
    );
  }
  if (item?.kind !== "notice") return null;
  const text = item.text.trim();
  return (
    <MessageActivityRow
      expansion={scope.feed.expansion}
      expansionKey={expansionKey}
      icon={
        item.tone === "error"
          ? { ios: "xmark", android: "close" }
          : { ios: "bolt", android: "bolt" }
      }
      iconColor={props.env.iconSubtleColor}
      label={text}
      bodyText={item.tone === "error"}
      detail={text || null}
      isFailed={false}
      timestamp={undefined}
    />
  );
});
