import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { T, useGT } from "gt-react-native";
import type { AgentId } from "@solus/contracts/types";
import {
  awaitsUsageData,
  buildUsageOverview,
  hasUsageSectionContent,
  type UsageAccountEntry,
} from "@solus/client-core/usage-limits";
import { sha256Hex } from "@solus-mobile/lib/shared/digests";
import { useListened } from "@solus-mobile/app/app-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useNowMinuteMs } from "../../lib/clock";
import { UsageHarnessBlock } from "../usage/UsageSettingsViews";
import { UsageReadingHarness } from "../usage/UsageHarnessSkeleton";
import { solus } from "../../runtime";

const USAGE_PROVIDERS: ReadonlySet<AgentId> = new Set(["claude-code", "codex", "antigravity"]);

export function useUsageLimitsOffered(hostId: string, provider: AgentId): boolean {
  return useListened(
    solus.connections.changes,
    () => USAGE_PROVIDERS.has(provider) && solus.connections.may(hostId, "host.usage.read"),
  );
}

export function ComposerUsageLimits({
  hostId,
  provider,
  maxHeight,
  onClose,
}: {
  readonly hostId: string;
  readonly provider: AgentId;
  readonly maxHeight: number;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const now = useNowMinuteMs();
  const mayRead = useUsageLimitsOffered(hostId, provider);
  const connection = useListened(solus.connections.changes, () => mayRead ? solus.connections.existing(hostId) : null);
  const connected = useListened(
    solus.connections.changes,
    () => solus.connections.existing(hostId)?.state.readiness === "ready",
  );
  const subscribe = useCallback(
    (notify: () => void) =>
      connection?.facts.subscribe((key) => {
        if (key === "usage") notify();
      }) ?? (() => {}),
    [connection],
  );
  const fact = useSyncExternalStore(subscribe, () => connection?.facts.get("usage"));
  useEffect(() => connection?.facts.watchUsage(), [connection]);
  const label = useListened(solus.connections.changes, () => solus.connections.nameOf(hostId) ?? hostId);
  const group = useMemo(() => {
    if (!fact || fact.state !== "ready") return null;
    const overview = buildUsageOverview(
      [{ serverId: hostId, label, connected, state: "ready", snapshots: fact.value }],
      now,
    );
    return overview.providers.find((entry) => entry.provider === provider) ?? null;
  }, [fact, hostId, label, connected, now, provider]);
  const openAccount = (account: UsageAccountEntry) => {
    navigation.navigate("SettingsUsageAccount", {
      accountKey: sha256Hex(account.key),
      windowId: account.provider,
      windowKind: account.provider,
      environmentIds: account.hosts.map((host) => host.serverId),
      now,
    });
  };
  const close = (
    <Pressable
      accessibilityLabel={gt("Dismiss usage limits")}
      accessibilityRole="button"
      hitSlop={12}
      onPress={onClose}
      className="-me-1 p-1 active:opacity-60"
    >
      <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" type="monochrome" />
    </Pressable>
  );
  const message = !connection || !connected
    ? gt("Reconnect to this host to see usage limits.")
    : fact?.state === "error"
      ? gt("Could not read usage limits.")
      : fact?.state === "ready" && (!group || !hasUsageSectionContent(group))
        ? gt("This provider does not report limits.")
        : null;
  return (
    <View className="overflow-hidden rounded-[20px] border-continuous bg-card">
      <View className="flex-row items-center gap-3 px-4 pt-3">
        <Text className="min-w-0 flex-1 text-base text-foreground">
          <T>Usage limits</T>
        </Text>
        {close}
      </View>
      <ScrollView bounces={false} showsVerticalScrollIndicator={false} style={{ maxHeight }}>
        <View className="px-4 pb-1">
          {message !== null ? (
            <Text className="py-3 text-xs text-foreground-muted">{message}</Text>
          ) : !group ? (
            <View accessibilityLabel={gt("Loading usage limits")} className="items-center py-4">
              <ActivityIndicator />
            </View>
          ) : awaitsUsageData(group) ? (
            <UsageReadingHarness group={group} />
          ) : (
            <UsageHarnessBlock
              group={group}
              displayMode="remaining"
              showHosts={false}
              showReport
              onSelectAccount={openAccount}
            />
          )}
        </View>
      </ScrollView>
    </View>
  );
}
