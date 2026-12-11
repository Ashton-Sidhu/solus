import type { ViewedImagesRow as ViewedImagesFeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { useTranscriptItems } from "@solus-mobile/features/threads/use-transcript-items";
import { viewedImagePath } from "@solus/client-core/viewed-workspace-image";
import { memo } from "react";
import { View } from "react-native";

import { MarkdownImageAvailableWidthContext } from "../ThreadMarkdownImage";
import { useFeedRowScope } from "./feed-row-scope";
import type { WorkRowEnvironment } from "./work-environment";

const VIEWED_IMAGE_GAP = 8;

export const ViewedImagesRow = memo(function ViewedImagesRow(props: {
  readonly row: ViewedImagesFeedRow;
  readonly env: WorkRowEnvironment;
}) {
  const { row, env } = props;
  const scope = useFeedRowScope();
  const items = useTranscriptItems(scope.items, row.itemIds);
  const paths = new Set<string>();
  for (const item of items) {
    if (item.kind !== "tool") continue;
    const path = item.viewedImagePath ?? viewedImagePath(item.toolName, item.input, item.status);
    if (path) paths.add(path);
  }
  if (paths.size === 0) return null;
  const thumbnailWidth = Math.floor((env.contentWidth - VIEWED_IMAGE_GAP) / 2);
  return (
    <MarkdownImageAvailableWidthContext value={thumbnailWidth}>
      <View className="flex-row flex-wrap pb-2" style={{ gap: VIEWED_IMAGE_GAP }}>
        {Array.from(paths, (path) => (
          <View key={path} style={{ width: thumbnailWidth }}>
            {env.renderViewedImage(path)}
          </View>
        ))}
      </View>
    </MarkdownImageAvailableWidthContext>
  );
});
