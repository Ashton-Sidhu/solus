import type { TurnFoldRow as TurnFoldFeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { formatDuration } from "@solus-mobile/lib/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ThreadDisclosureChevron } from "../thread-work-log";
import { useFeedRowScope } from "./feed-row-scope";
import type { WorkRowEnvironment } from "./work-environment";
import { foldMinHeight, WorkFoldTimer } from "./work-fold";

interface TurnFoldProps {
  readonly row: TurnFoldFeedRow;
  readonly env: WorkRowEnvironment;
}

function LiveTurnFold({ row, env }: TurnFoldProps) {
  const scope = useFeedRowScope();
  const startedAtMs = row.startedAt || null;
  return <WorkFoldTimer hostId={scope.hostId} startedAtMs={startedAtMs} rowSizing={env.rowSizing} />;
}

function SettledTurnFold({ row, env }: TurnFoldProps) {
  const gt = useGT();
  const messages = useMessages();
  const scope = useFeedRowScope();
  const duration = row.durationMs === null ? null : formatDuration(row.durationMs, messages);
  const label = row.hasRunningWork
    ? gt("Working")
    : duration
      ? gt("Worked for {duration}", { duration })
      : gt("Worked");

  return (
    <View className="min-w-0 flex-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: row.isExpanded }}
        onPress={() => {
          env.onWillToggleRow(row.key);
          scope.feed.expansion.setOpen(row.turnKey, !row.isExpanded);
        }}
        hitSlop={4}
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2"
        style={{ minHeight: foldMinHeight(env.rowSizing) }}
      >
        <Text
          key={env.rowSizing.textSizeKey}
          numberOfLines={1}
          className="shrink font-t3-medium text-sm tabular-nums text-foreground-muted"
        >
          {label}
        </Text>
        <ThreadDisclosureChevron
          expanded={row.isExpanded}
          collapsedDirection="right"
          size={15}
          tintColor={env.iconSubtleColor}
        />
      </Pressable>
    </View>
  );
}

export const TurnFoldRow = memo(function TurnFoldRow(props: TurnFoldProps) {
  return (
    <View className="mb-1 flex-row items-center border-b border-border-subtle px-2">
      {props.row.isLive ? <LiveTurnFold {...props} /> : <SettledTurnFold {...props} />}
      {props.env.renderTurnFoldAccessory?.(props.row)}
    </View>
  );
});
