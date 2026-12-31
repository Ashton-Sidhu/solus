import type { TurnFoldRow as TurnFoldFeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { formatDuration } from "@solus-mobile/lib/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { memo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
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
  const startedAtMs = row.startedAt || null;
  return <WorkFoldTimer startedAtMs={startedAtMs} rowSizing={env.rowSizing} />;
}

function foldLabel(row: TurnFoldFeedRow, duration: string | null, gt: ReturnType<typeof useGT>): string {
  if (row.hasRunningWork) return gt("Working");
  if (!row.isStopped) return duration ? gt("Worked for {duration}", { duration }) : gt("Worked");
  if (row.isStoppedByYou) return duration ? gt("You stopped after {duration}", { duration }) : gt("You stopped this response");
  if (row.stopperName === null) return duration ? gt("Stopped after {duration}", { duration }) : gt("Stopped");
  const name = row.stopperName;
  return duration ? gt("{name} stopped after {duration}", { name, duration }) : gt("{name} stopped this response", { name });
}

function SettledTurnFold({ row, env }: TurnFoldProps) {
  const gt = useGT();
  const messages = useMessages();
  const scope = useFeedRowScope();
  const [request, setRequest] = useState<"idle" | "loading" | "failed">("idle");
  const duration = row.durationMs === null ? null : formatDuration(row.durationMs, messages);
  const label = foldLabel(row, duration, gt);

  return (
    <View className="min-w-0 flex-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: row.isExpanded }}
        disabled={request === "loading"}
        onPress={async () => {
          if (row.deferredIds.length) {
            setRequest("loading");
            const load = scope.store
              ? scope.store.controller.revealWork(row.deferredIds)
              : scope.revealWork?.(row.deferredIds);
            const ready = await load?.catch(() => false);
            setRequest(ready ? "idle" : "failed");
            if (!ready) return;
          }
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
          {request === "failed" ? gt("Try again") : label}
        </Text>
        {request === "loading" ? <AppActivityIndicator size="small" /> : <ThreadDisclosureChevron
          expanded={row.isExpanded}
          collapsedDirection="right"
          size={15}
          tintColor={env.iconSubtleColor}
        />}
      </Pressable>
    </View>
  );
}

export const TurnFoldRow = memo(function TurnFoldRow(props: TurnFoldProps) {
  return (
    <View className="mb-1 flex-row items-center border-b border-border-subtle px-2">
      {props.row.isLive ? <LiveTurnFold {...props} /> : <SettledTurnFold key={props.row.key} {...props} />}
      {props.env.renderTurnFoldAccessory?.(props.row)}
    </View>
  );
});
