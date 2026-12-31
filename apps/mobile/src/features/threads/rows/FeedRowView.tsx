import { ThoughtRow, TurnEndCard } from "./ActivityCards";
import { WorkCards } from "./WorkCards";
import { TurnChanges, TurnLinks } from "./TurnResources";
import type { FeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { memo } from "react";

import { AgentGroupRow } from "./AgentGroupRow";
import { ArtifactRow } from "./ArtifactRow";
import { AssistantMessageRow } from "./AssistantMessageRow";
import { CardRow, GalleryRow, ToolOutputs } from "./CardRow";
import { CompactionRow } from "./CompactionRow";
import type { MessageRowEnvironment } from "./message-environment";
import { NoticeRow } from "./NoticeRow";
import { NotificationRow } from "./NotificationRow";
import { QueuedPromptRow } from "./QueuedPromptRow";
import { SendingFoldRow } from "./SendingFoldRow";
import { ThinkingRow } from "./ThinkingRow";
import { ToolGroupDetailsRow } from "./ToolGroupDetailsRow";
import { ToolGroupRow } from "./ToolGroupRow";
import { ToolRow } from "./ToolRow";
import { TurnFoldRow } from "./TurnFoldRow";
import { UserMessageRow } from "./UserMessageRow";
import { ViewedImagesRow } from "./ViewedImagesRow";
import type { WorkRowEnvironment } from "./work-environment";

export const FeedRowView = memo(function FeedRowView(props: {
  readonly row: FeedRow;
  readonly messageEnv: MessageRowEnvironment;
  readonly workEnv: WorkRowEnvironment;
}) {
  const { row, messageEnv, workEnv } = props;
  switch (row.kind) {
    case "user":
      return <UserMessageRow row={row} env={messageEnv} />;
    case "assistant":
      return <AssistantMessageRow row={row} env={messageEnv} />;
    case "notice":
      return <NoticeRow row={row} env={messageEnv} />;
    case "compaction":
      return <CompactionRow row={row} env={messageEnv} />;
    case "artifact":
      return <ArtifactRow row={row} env={messageEnv} />;
    case "card":
    case "live-app":
    case "failed-send":
      return <CardRow row={row} env={messageEnv} />;
    case "thought":
      return <ThoughtRow id={row.itemId} color={messageEnv.iconSubtleColor} />;
    case "tool":
      return <ToolRow row={row} env={workEnv} />;
    case "tool-group":
      return <ToolGroupRow row={row} env={workEnv} />;
    case "tool-group-details":
      return <ToolGroupDetailsRow row={row} env={workEnv} />;
    case "viewed-images":
      return <ViewedImagesRow row={row} env={workEnv} />;
    case "agent-group":
      return <AgentGroupRow row={row} env={workEnv} />;
    case "turn-fold":
      return <TurnFoldRow row={row} env={workEnv} />;
    case "thinking":
      return <ThinkingRow row={row} env={workEnv} />;
    case "sending-fold":
      return <SendingFoldRow row={row} env={workEnv} />;
    default:
      return <TurnCard row={row} messageEnv={messageEnv} workEnv={workEnv} />;
  }
});

function TurnCard({
  row,
  messageEnv,
  workEnv,
}: {
  row: Extract<
    FeedRow,
    { kind: "changes" | "links" | "queued-prompt" | "notification" | "end" | "works" | "outputs" | "gallery" }
  >;
  messageEnv: MessageRowEnvironment;
  workEnv: WorkRowEnvironment;
}) {
  switch (row.kind) {
    case "changes":
      return <TurnChanges row={row} />;
    case "links":
      return <TurnLinks artifacts={row.artifacts} env={messageEnv} />;
    case "notification":
      return <NotificationRow row={row} env={messageEnv} />;
    case "queued-prompt":
      return <QueuedPromptRow row={row} env={messageEnv} />;
    case "end":
      return <TurnEndCard row={row} color={workEnv.iconSubtleColor} />;
    case "works":
      return <WorkCards ids={row.itemIds} linkedWorks={row.linkedWorks} env={messageEnv} />;
    case "outputs":
      return <ToolOutputs ids={row.itemIds} />;
    case "gallery":
      return <GalleryRow key={row.key} ids={row.itemIds} contentWidth={workEnv.contentWidth} />;
  }
}
