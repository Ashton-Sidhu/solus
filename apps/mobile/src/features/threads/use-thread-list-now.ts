import { useState } from "react";

import { useNowAfter, useNowMinuteMs } from "../../lib/clock";
import { nextSnoozeWakeAfter } from "./threadListV2";

export function useThreadListNow(
  threads: ReadonlyArray<{ readonly snoozedUntil?: string | null }>,
): string {
  const minuteMs = useNowMinuteMs();
  const [latestMs, setLatestMs] = useState(minuteMs);
  const afterWakeMs = useNowAfter(nextSnoozeWakeAfter(threads, Math.max(minuteMs, latestMs)));
  const nowMs = Math.max(minuteMs, afterWakeMs, latestMs);
  if (nowMs !== latestMs) setLatestMs(nowMs);
  return new Date(nowMs).toISOString();
}
