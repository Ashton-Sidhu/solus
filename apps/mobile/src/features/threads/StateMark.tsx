import { toServerClock } from "@solus-mobile/lib/clock";
import { formatWorkingDurationLabel } from "@solus-mobile/lib/client/state/models";
import { useMessages } from "gt-react-native";
import { Platform, Text as RNText } from "react-native";

import { useVisibleSecondClock } from "./use-visible-second-clock";

const TABULAR_DURATION_STYLE = {
  fontFamily: Platform.OS === "ios" ? "System" : "sans-serif",
  fontWeight: "700",
  fontVariant: ["tabular-nums"],
} as const;

export function StateMarkDuration(props: {
  readonly environmentId: string;
  readonly startedAt: string | null;
  readonly leadingSpace: boolean;
}) {
  const messages = useMessages();
  const startedAtMs = Date.parse(props.startedAt ?? "");
  const nowMs = useVisibleSecondClock(Number.isFinite(startedAtMs));
  if (!Number.isFinite(startedAtMs)) return null;
  return (
    <>
      {props.leadingSpace ? " " : null}
      <RNText style={TABULAR_DURATION_STYLE}>
        {formatWorkingDurationLabel(
          toServerClock(props.environmentId, nowMs) - startedAtMs,
          messages,
        )}
      </RNText>
    </>
  );
}

