import { Pressable, View } from "react-native";
import { usageAccountName, usageReset, usageScopeName, usageSource } from "@solus/client-core/usage-balances";
import { formatUsagePercent, paceLabel, type UsageAccountEntry, type UsageDisplayMode } from "@solus/client-core/usage-limits";
import { AppText as Text } from "../../components/ui/AppText";

export function UsageAccountBalances({
  account,
  displayMode,
  grouped = false,
  onSelectAccount,
}: {
  account: UsageAccountEntry;
  displayMode: UsageDisplayMode;
  grouped?: boolean;
  onSelectAccount?: (account: UsageAccountEntry) => void;
}) {
  const limits = account.balances.map((balance, index) => (
    <View className="gap-2" key={index}>
      <Text className={balance.status === "blocked" ? "text-xs font-t3-medium text-destructive" : balance.status === "available" ? "text-xs font-t3-medium text-emerald-700 dark:text-emerald-400" : "text-xs font-t3-medium text-foreground-muted"}>
        {balance.label ? balance.label + " · " : ""}{balance.summary}
      </Text>
      {balance.windows.map((window) => {
        const value = formatUsagePercent(window.remainingPercent, window.usedPercent, displayMode);
        return (
          <View key={window.id} className="gap-1">
            <View className="flex-row flex-wrap items-baseline justify-between gap-x-2">
              <Text className="text-sm text-foreground">{window.label}</Text>
              <Text className="text-sm font-t3-semibold tabular-nums text-foreground">
                {value.formatted}{value.suffix}
              </Text>
            </View>
            <View className="h-1.5 overflow-hidden rounded-full bg-subtle">
              <View
                className={balance.status === "stale" ? "h-full rounded-full bg-foreground-tertiary" : window.remainingPercent === 0 ? "h-full rounded-full bg-destructive" : "h-full rounded-full bg-foreground"}
                style={{ width: `${value.barPercent}%` }}
              />
            </View>
            <Text className="text-xs text-foreground-muted">
              {usageReset(window)}
              {balance.status === "available" && window.pace ? " · " + paceLabel(window.pace) : ""}
              {!onSelectAccount && balance.status === "available" && window.paceRemainingPercent !== null
                ? ` · Even pace would leave ${window.paceRemainingPercent}%` : ""}
            </Text>
          </View>
        );
      })}
    </View>
  ));
  if (!onSelectAccount) return <View className="gap-4 px-4 py-3">{limits}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Opens account details"
      onPress={() => onSelectAccount(account)}
      className="gap-2.5 border-t border-border-subtle py-3 active:opacity-60"
    >
      <View className="gap-1">
        <View className="flex-row flex-wrap items-baseline justify-between gap-x-2">
          <Text className="text-sm font-t3-semibold text-foreground">{grouped ? usageScopeName(account) : usageAccountName(account)}</Text>
          {account.planType ? <Text className="text-xs text-foreground-muted">{account.planType}</Text> : null}
        </View>
        <Text className="text-xs text-foreground-muted">{usageSource(account)}</Text>
      </View>
      {limits}
    </Pressable>
  );
}
