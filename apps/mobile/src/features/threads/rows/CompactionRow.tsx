import { compactionDividerText } from "@solus/contracts/context-compaction";
import { useListened } from "@solus-mobile/app/app-context";
import type { ItemRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import { memo, useCallback } from "react";
import { ThreadContextDivider } from "../thread-context-divider";
import { useFeedRowScope } from "./feed-row-scope";
import type { MessageRowEnvironment } from "./message-environment";

export const CompactionRow = memo(function CompactionRow(props: {
  readonly row: ItemRow;
  readonly env: MessageRowEnvironment;
}) {
  const { feed, items } = useFeedRowScope();
  const item = useTranscriptItem(items, props.row.itemId);
  const isSessionWorking = useListened(
    feed.changes,
    useCallback(() => feed.summary().isWorking, [feed]),
  );
  if (item?.kind !== "compaction") return null;
  const { label, detail } = compactionDividerText(item.compaction);
  return (
    <ThreadContextDivider
      label={(detail ? `${label} ${detail}` : label)
        .replace(/ (→|tokens)/g, " $1")
        .replace(/→ /g, "→ ")}
      icon="arrow.down.right.and.arrow.up.left"
      iconColor={props.env.iconSubtleColor}
      active={item.compaction.isRunning === true && isSessionWorking}
    />
  );
});
