import { useAtomValue } from "@effect/atom-react";
import {
  hideHostLoad,
  hostLoadNotice,
  type HostLoadHide,
  nextHostLoadDismissalExpiry,
  shownHostLoadKinds,
} from "@solus/client-core/host-load-notice";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { Toast } from "../../components/ui/Toast";
import { useNowMinuteMs } from "../../lib/clock";
import { useHostLoads } from "../../solus/host-loads";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

/**
 * The machine load warning, from T3 Code's `HostPressurePill` (#45273). Only a
 * severe cause earns one. The bottom slot holds one host's notice at a time;
 * when it is hidden, the next strained host's notice shows. It expands in place
 * to explain and offer hide options; swiping it away hides it until it clears.
 */
export function HostLoadPill() {
  const gt = useGT();
  const { loads, hostCount } = useHostLoads();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const minute = useNowMinuteMs();
  const [expiredAt, setExpiredAt] = useState(0);
  const [expanded, setExpanded] = useState(false);
  // Until preferences load it is unknown what was hidden, so nothing shows rather than flashing.
  const dismissals = AsyncResult.isSuccess(preferences)
    ? (preferences.value.hostLoadDismissals ?? [])
    : null;
  const now = Math.max(minute, expiredAt);
  // A timed hide ends on time, not on the next minute tick.
  const nextExpiry = dismissals === null ? null : nextHostLoadDismissalExpiry(dismissals, now);
  useEffect(() => {
    if (nextExpiry === null) return;
    const timer = setTimeout(() => setExpiredAt(Date.now()), Math.max(0, nextExpiry - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [nextExpiry]);
  if (dismissals === null) return null;
  const strained = loads.flatMap((entry) => {
    const kinds = shownHostLoadKinds(dismissals, entry.hostId, entry.load, now);
    const notice = hostLoadNotice(entry.load, kinds, hostCount > 1 ? entry.label : null);
    return notice ? [{ ...entry, kinds, notice }] : [];
  });
  const shown = strained[0];
  if (shown === undefined) return null;
  const hide = (choice: HostLoadHide) => {
    setExpanded(false);
    void savePreferences({
      transform: (current) => ({
        hostLoadDismissals: hideHostLoad(current.hostLoadDismissals ?? [], [shown], choice, Date.now()),
      }),
    });
  };
  return (
    <Toast
      // A swipe leaves the toast parked off screen until the hide saves; another warning starts afresh.
      key={`${shown.hostId}:${shown.kinds.join()}`}
      message={shown.notice.title}
      tone="warning"
      singleLine
      dismissMode="swipe"
      onDismiss={() => hide("untilClear")}
      expanded={expanded}
      onExpandedChange={setExpanded}
    >
      <View className="gap-3">
        <AppText textRole="footnote" className="text-foreground-muted">
          {shown.notice.description}
        </AppText>
        <AppText textRole="footnote" className="text-foreground-muted">
          {gt("Dismiss notice")}
        </AppText>
        <View className="-mt-1 flex-row flex-wrap gap-x-5 gap-y-2">
          <HideOption label={gt("Until it clears")} onPress={() => hide("untilClear")} />
          <HideOption label={gt("1 hour")} onPress={() => hide("hour")} />
          <HideOption label={gt("Tomorrow")} onPress={() => hide("tomorrow")} />
        </View>
      </View>
    </Toast>
  );
}

/** Text actions, so all three fit on one line in a phone-width pill. */
function HideOption(props: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={12}
      onPress={props.onPress}
      className="active:opacity-70"
    >
      <AppText textRole="footnote" className="font-t3-medium text-primary-text">
        {props.label}
      </AppText>
    </Pressable>
  );
}
