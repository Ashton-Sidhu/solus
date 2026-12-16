import type { ItemRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { artifactHtmlRender } from "@solus-mobile/features/conversation/lib/artifacts";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import { memo, useMemo } from "react";
import { ThreadHtmlRender } from "../HtmlRenderWebView";
import { PublishWorkAction } from "./PublishWorkAction";
import { useFeedRowScope } from "./feed-row-scope";
import type { MessageRowEnvironment } from "./message-environment";

export const ArtifactRow = memo(function ArtifactRow(props: {
  readonly row: ItemRow;
  readonly env: MessageRowEnvironment;
}) {
  const scope = useFeedRowScope();
  const item = useTranscriptItem(scope.items, props.row.itemId);
  const render = useMemo(
    () => (item?.kind === "artifact" ? artifactHtmlRender(item) : null),
    [item],
  );
  if (!render || item?.kind !== "artifact") return null;
  return (
    <ThreadHtmlRender
      environmentId={scope.hostId}
      threadId={scope.sessionId}
      render={render}
      frameWidth={props.env.contentWidth}
      iconColor={props.env.iconSubtleColor}
      action={
        <PublishWorkAction compact workId={item.workId} workType="artifact" title={item.title} />
      }
    />
  );
});
