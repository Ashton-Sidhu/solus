import type { ConversationMeta, ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useDeadlinePassed } from "../../lib/clock";

const selectLimitResetMs = (meta: ConversationMeta): number | null | undefined =>
  meta.status !== "rate_limited" || meta.rateLimit === null
    ? undefined
    : meta.rateLimit.resetsAt === null
      ? null
      : meta.rateLimit.resetsAt * 1000;

export function UsageLimitRecoveryCard({ store }: { readonly store: ConversationStore }) {
  const gt = useGT();
  const resetMs = useConversationMeta(store, selectLimitResetMs);
  const resetPassed = useDeadlinePassed(resetMs ?? null);
  if (resetMs === undefined) return null;
  const resetDate =
    resetMs === null
      ? null
      : new Date(resetMs).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        });
  return (
    <View className="mx-3 mb-2 rounded-xl border border-warning-foreground/25 bg-screen p-3">
      <Text className="text-sm text-warning-foreground">
        {resetDate === null
          ? gt(
              "Usage limit reached. The provider did not report a reset time. Retry manually when your limit is available.",
            )
          : resetPassed
            ? gt("Usage limit reached. Reset {date}.", { date: resetDate })
            : gt("Usage limit reached. Resets {date}.", { date: resetDate })}
      </Text>
    </View>
  );
}
