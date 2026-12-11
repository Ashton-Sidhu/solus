import type { ToolRow as ToolFeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import {
  summarizeToolGroup,
  toolActivitySummary,
} from "@solus-mobile/features/threads/thread-work-log-presentation";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import { memo } from "react";

import { WorkLogBlock } from "../work-log-layout";
import { useFeedRowScope } from "./feed-row-scope";
import type { WorkRowEnvironment } from "./work-environment";
import { WorkToolLine } from "./work-tool-line";

export const ToolRow = memo(function ToolRow(props: {
  readonly row: ToolFeedRow;
  readonly env: WorkRowEnvironment;
}) {
  const { row, env } = props;
  const scope = useFeedRowScope();
  const item = useTranscriptItem(scope.items, row.itemId);
  if (item?.kind !== "tool") return null;
  const label =
    row.isLive || item.status === "running"
      ? toolActivitySummary(item)
      : summarizeToolGroup([item]);
  return (
    <WorkLogBlock continues={row.continuesWorkLog}>
      <WorkToolLine
        item={item}
        env={env}
        anchorRowKey={row.key}
        isLive={row.isLive}
        standInLabel={label}
        standInGroupId={row.groupId}
      />
    </WorkLogBlock>
  );
});
