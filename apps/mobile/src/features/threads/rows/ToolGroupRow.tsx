import type { ToolGroupRow as ToolGroupFeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import type { ToolItem } from "@solus-mobile/features/conversation/lib/tool-item";
import {
  summarizeToolGroup,
  toolActivitySummary,
  toolIconKind,
} from "@solus-mobile/features/threads/thread-work-log-presentation";
import { useTranscriptItems } from "@solus-mobile/features/threads/use-transcript-items";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { memo } from "react";
import { View } from "react-native";

import { ShimmeringWorkContent, ThreadDisclosureChevron } from "../thread-work-log";
import { WorkLogBlock, WorkLogIconSlot, WorkLogLabel, WorkLogPressable } from "../work-log-layout";
import { useFeedRowScope } from "./feed-row-scope";
import type { WorkRowEnvironment } from "./work-environment";
import { workShimmerIcon, WorkToolIcon } from "./work-tool-icon";

export const ToolGroupRow = memo(function ToolGroupRow(props: {
  readonly row: ToolGroupFeedRow;
  readonly env: WorkRowEnvironment;
}) {
  const { row, env } = props;
  const gt = useGT();
  const scope = useFeedRowScope();
  const items = useTranscriptItems(scope.items, row.itemIds);
  const tools = items.filter((item): item is ToolItem => item.kind === "tool");
  const lastTool = tools.at(-1);
  if (!lastTool) return null;
  const liveTool = tools.findLast((tool) => tool.status === "running") ?? lastTool;
  const summary = row.isLive ? toolActivitySummary(liveTool) : summarizeToolGroup(tools);
  const iconKind = toolIconKind(row.isLive ? [liveTool] : tools);
  const hasFailure = lastTool.status === "error";
  const count = row.itemIds.length;

  return (
    <WorkLogBlock layout="group-header">
      <View className="flex-row items-center">
        <View className="min-w-0 flex-1">
          <WorkLogPressable
            accessibilityRole="button"
            accessibilityState={{ expanded: row.isExpanded }}
            accessibilityLabel={
              hasFailure ? gt("{preview}, tool call failed", { preview: summary }) : summary
            }
            accessibilityHint={
              row.isExpanded
                ? gt(
                    "{count, plural, one {Double tap to hide {count} tool call.} other {Double tap to hide {count} tool calls.}}",
                    { count },
                  )
                : gt(
                    "{count, plural, one {Double tap to show {count} tool call.} other {Double tap to show {count} tool calls.}}",
                    { count },
                  )
            }
            onPress={() => {
              void Haptics.selectionAsync();
              env.onWillToggleRow(row.key);
              scope.feed.expansion.toggle(row.groupId);
            }}
            rowSizing={env.rowSizing}
          >
            {row.isShimmering ? (
              <ShimmeringWorkContent
                icon={workShimmerIcon(iconKind)}
                iconSubtleColor={env.iconSubtleColor}
                label={summary}
                showIcon
              />
            ) : (
              <>
                <WorkLogIconSlot>
                  <WorkToolIcon kind={iconKind} color={env.iconSubtleColor} />
                </WorkLogIconSlot>
                <WorkLogLabel>{summary}</WorkLogLabel>
              </>
            )}
            <ThreadDisclosureChevron
              expanded={row.isExpanded}
              collapsedDirection="down"
              size={11}
              tintColor={env.iconSubtleColor}
            />
          </WorkLogPressable>
        </View>
      </View>
    </WorkLogBlock>
  );
});
