import {
  hideHostLoad,
  hostLoadNotice,
  type HostLoadHide,
  type HostLoadMetric,
  nextHostLoadDismissalExpiry,
  shownHostLoadKinds,
} from "@solus/client-core/host-load-notice";
import { useListened } from "@solus-mobile/app/app-context";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { hostLoadDismissalsPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { Toast } from "../../components/ui/Toast";
import { useNowMinuteMs } from "../../lib/clock";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useCanContinueOnHost } from "../threads/session-continuation";
import { useHostLoads } from "./host-loads";
import { solus } from "../../runtime";

export function HostLoadPill() {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const { height } = useWindowDimensions();
  const loads = useHostLoads();
  const dismissals = useDevicePreference(solus.devicePreferences, hostLoadDismissalsPreference) ?? [];
  const minute = useNowMinuteMs();
  const [expiredAt, setExpiredAt] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const now = Math.max(minute, expiredAt);
  const nextExpiry = nextHostLoadDismissalExpiry(dismissals, now);
  useEffect(() => {
    if (nextExpiry === null) return;
    const timer = setTimeout(() => setExpiredAt(Date.now()), Math.max(0, nextExpiry - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [nextExpiry]);
  const strained = loads.flatMap((entry) => {
    const kinds = shownHostLoadKinds(dismissals, entry.hostId, entry.load, now);
    const notice = hostLoadNotice(entry.load, kinds, entry.label);
    return notice ? [{ ...entry, kinds, notice }] : [];
  });
  const shown = strained[0];
  if (shown === undefined) return null;
  const hide = (choice: HostLoadHide) => {
    setExpanded(false);
    solus.devicePreferences.set(
      hostLoadDismissalsPreference,
      hideHostLoad(solus.devicePreferences.get(hostLoadDismissalsPreference) ?? [], [shown], choice, Date.now()),
    );
  };
  return (
    <Toast
      key={`${shown.hostId}:${shown.kinds.join()}`}
      message={shown.notice.title}
      badge={shown.notice.headline}
      tone="warning"
      singleLine={!shown.load.readings.memory?.solus}
      dismissMode="swipe"
      onDismiss={() => hide("untilClear")}
      expanded={expanded}
      onExpandedChange={setExpanded}
    >
      <ScrollView style={{ maxHeight: height * 0.55 }} contentContainerClassName="gap-3">
        {shown.notice.metrics.map((metric) => (
          <MetricRow key={metric.label} metric={metric} />
        ))}
        {shown.notice.agents.length > 0 ? (
          <View className="gap-1 border-t border-border pt-2">
            <AppText textRole="footnote" className="font-t3-medium">{gt("Largest agents")}</AppText>
            {shown.notice.agents.map((agent, index) => {
              const target = agent.session;
              return (
                <View key={target?.id ?? index} className="min-h-8 flex-row items-center gap-2">
                  {target ? (
                    <Pressable
                      accessibilityRole="link"
                      className="min-h-10 min-w-0 flex-1 justify-center active:opacity-70"
                      onPress={() => {
                        setExpanded(false);
                        selectDetail({ name: "Thread", params: { environmentId: shown.hostId, threadId: target.id } });
                      }}
                    >
                      <AppText textRole="footnote" numberOfLines={1} className="font-t3-medium text-primary-text underline">
                        {target.title}
                      </AppText>
                      <AppText textRole="label" className="text-foreground-muted">{agent.provider}</AppText>
                    </Pressable>
                  ) : (
                    <AppText textRole="footnote" className="flex-1 text-foreground-muted">{agent.provider}</AppText>
                  )}
                  <AppText textRole="footnote" className="font-t3-medium" style={{ fontVariant: ["tabular-nums"] }}>
                    {agent.value}
                  </AppText>
                  {target ? (
                    <MoveOption hostId={shown.hostId} sessionId={target.id} title={target.title} onPress={() => setExpanded(false)} />
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : null}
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
      </ScrollView>
    </Toast>
  );
}

function MetricRow(props: { readonly metric: HostLoadMetric }) {
  const { metric } = props;
  return (
    <View className="gap-1">
      <View className="flex-row items-baseline justify-between gap-2">
        <AppText textRole="footnote" className="text-foreground-muted">
          {metric.label}
        </AppText>
        <AppText textRole="footnote" className="font-t3-medium" style={{ fontVariant: ["tabular-nums"] }}>
          {metric.value}
        </AppText>
      </View>
      {metric.fill !== null ? (
        <View className="h-1.5 rounded-full bg-subtle-strong" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View className="h-full rounded-full bg-warning-foreground" style={{ width: `${metric.fill * 100}%` }} />
          {metric.limit !== null ? (
            <View
              className="absolute h-3 w-0.5 rounded-full bg-foreground-muted"
              style={{ top: -3, left: `${metric.limit * 100}%` }}
            />
          ) : null}
        </View>
      ) : null}
      {metric.detail ? (
        <AppText textRole="label" className="text-foreground-muted">
          {metric.detail}
        </AppText>
      ) : null}
    </View>
  );
}

function MoveOption(props: {
  readonly hostId: string;
  readonly sessionId: string;
  readonly title: string;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const canContinue = useCanContinueOnHost(props.hostId, props.sessionId);
  const hasOtherHost = useListened(solus.registry.changes, () =>
    solus.registry.hosts().some((host) => host.id !== props.hostId),
  );
  if (!canContinue || !hasOtherHost) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Move {title} to another host", { title: props.title })}
      hitSlop={12}
      className="min-h-10 justify-center active:opacity-70"
      onPress={() => {
        props.onPress();
        navigation.navigate("NewTaskEnvironment", {
          continueOn: { environmentId: props.hostId, threadId: props.sessionId },
        });
      }}
    >
      <AppText textRole="footnote" className="font-t3-medium text-primary-text">
        {gt("Move")}
      </AppText>
    </Pressable>
  );
}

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
