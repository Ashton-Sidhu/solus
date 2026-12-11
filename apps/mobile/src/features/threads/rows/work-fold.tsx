import { toServerClock } from "@solus-mobile/lib/clock";
import { formatDuration } from "@solus-mobile/lib/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { Text as SystemText, View } from "react-native";

import { useVisibleSecondClock } from "../use-visible-second-clock";
import { TURN_FOLD_HEIGHT, type WorkRowSizing } from "./work-sizing";

export function foldMinHeight(rowSizing: WorkRowSizing): number {
  return Math.max(TURN_FOLD_HEIGHT - 3.5, rowSizing.estimatedRowHeight);
}

export function WorkFoldTimer(props: {
  readonly hostId: string;
  readonly startedAtMs: number | null;
  readonly rowSizing: WorkRowSizing;
}) {
  const nowMs = toServerClock(props.hostId, useVisibleSecondClock(props.startedAtMs !== null));
  const gt = useGT();
  const messages = useMessages();
  const seconds =
    props.startedAtMs === null ? null : Math.floor((nowMs - props.startedAtMs) / 1_000);
  return (
    <View
      className="min-h-11 min-w-0 flex-1 flex-row items-center"
      style={{ minHeight: foldMinHeight(props.rowSizing) }}
    >
      <SystemText
        key={props.rowSizing.textSizeKey}
        numberOfLines={1}
        className="shrink font-medium text-sm text-foreground-muted"
        style={{ fontVariant: ["tabular-nums"] }}
      >
        {seconds === null
          ? gt("Working")
          : gt("Working for {duration}", {
              duration:
                seconds > 0
                  ? formatDuration(seconds * 1_000, messages)
                  : gt("{seconds}s", { seconds: 0 }),
            })}
      </SystemText>
    </View>
  );
}
