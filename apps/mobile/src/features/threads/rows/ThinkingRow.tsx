import type { ConversationMeta } from "@solus-mobile/features/conversation/conversation-store";
import type { ThinkingRow as ThinkingFeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import { providerStartupLabel } from "@solus/client-core/provider-startup";
import { useGT } from "gt-react-native";
import { memo } from "react";
import { View } from "react-native";

import { ProviderIcon } from "../../../components/ProviderIcon";
import { ShimmeringWorkContent } from "../thread-work-log";
import { useFeedRowScope } from "./feed-row-scope";
import type { WorkRowEnvironment } from "./work-environment";
import { useOptionalConversationMeta } from "./work-meta";

const selectProviderStartup = (meta: ConversationMeta) => meta.providerStartup;

export const ThinkingRow = memo(function ThinkingRow(props: {
  readonly row: ThinkingFeedRow;
  readonly env: WorkRowEnvironment;
}) {
  const { row, env } = props;
  const gt = useGT();
  const scope = useFeedRowScope();
  const startup = useOptionalConversationMeta(scope.store, selectProviderStartup, null);
  const shownStartup = row.isSending ? null : startup;
  const label = row.isSending
    ? gt("Sending…")
    : shownStartup
      ? providerStartupLabel(shownStartup)
      : gt("Thinking");
  return (
    <View
      accessible
      accessibilityLabel={label}
      className="-mx-1 flex-row items-center px-1.5"
      style={{ minHeight: env.rowSizing.estimatedRowHeight }}
    >
      <ShimmeringWorkContent
        icon="brain"
        iconNode={
          !shownStartup || shownStartup.provider === "replay" ? undefined : (
            <View style={{ opacity: 0.7 }}>
              <ProviderIcon
                provider={
                  shownStartup.provider === "claude-code" ? "claudeAgent" : shownStartup.provider
                }
                size={14}
              />
            </View>
          )
        }
        iconSubtleColor={env.iconSubtleColor}
        label={label}
        showIcon
      />
    </View>
  );
});
