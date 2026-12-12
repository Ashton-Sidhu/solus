import { useFeedOpen } from "@solus-mobile/features/conversation/feed/use-feed";
import type { ToolItem } from "@solus-mobile/features/conversation/lib/tool-item";
import {
  toolCopyText,
  toolHasDetail,
  toolIconKind,
  toolRowLabel,
} from "@solus-mobile/features/threads/thread-work-log-presentation";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { memo, useEffect, useState } from "react";
import { View } from "react-native";
import Animated, { FadeIn, LinearTransition } from "react-native-reanimated";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import {
  ShimmeringWorkContent,
  THREAD_DISCLOSURE_TRANSITION_MS,
  ThreadDisclosureChevron,
} from "../thread-work-log";
import { WorkLogIconSlot, WorkLogLabel, WorkLogPressable } from "../work-log-layout";
import { useFeedRowScope } from "./feed-row-scope";
import { isFreshMessage } from "./message-environment";
import type { WorkRowEnvironment } from "./work-environment";
import { toolDetailKey } from "./work-sizing";
import { WorkToolDetail } from "./work-tool-detail";
import { workShimmerIcon, WorkToolIcon } from "./work-tool-icon";

const LINE_LAYOUT_TRANSITION = LinearTransition.duration(THREAD_DISCLOSURE_TRANSITION_MS);
const LINE_ENTER_TRANSITION = FadeIn.duration(200);
const COPIED_MARK_MS = 1_200;

export const WorkToolLine = memo(function WorkToolLine(props: {
  readonly item: ToolItem;
  readonly env: WorkRowEnvironment;
  readonly anchorRowKey: string;
  readonly isLive: boolean;
  readonly standInLabel?: string;
  readonly standInGroupId?: string;
}) {
  const { item, env } = props;
  const gt = useGT();
  const scope = useFeedRowScope();
  const { feed } = scope;
  const detailKey = toolDetailKey(item.id);
  const isExpanded = useFeedOpen(feed.expansion, detailKey);
  const [copiedItemId, setCopiedItemId] = useState<string | null>(null);
  useEffect(() => {
    if (copiedItemId === null) return;
    const timeout = setTimeout(() => setCopiedItemId(null), COPIED_MARK_MS);
    return () => clearTimeout(timeout);
  }, [copiedItemId]);

  const label = props.standInLabel ?? toolRowLabel(item);
  const canExpand = toolHasDetail(item);
  const hasFailed = item.status === "error";
  const iconKind = toolIconKind([item]);
  const isFresh = isFreshMessage(item.timestamp, scope);

  return (
    <Animated.View
      layout={LINE_LAYOUT_TRANSITION}
      className="overflow-hidden"
      {...(isFresh ? { entering: LINE_ENTER_TRANSITION } : {})}
    >
      <WorkLogPressable
        accessibilityRole={canExpand ? "button" : undefined}
        accessibilityLabel={
          hasFailed ? gt("{preview}, tool call failed", { preview: label }) : label
        }
        accessibilityHint={
          canExpand
            ? isExpanded
              ? gt("Double tap to hide full details. Long press to copy.")
              : gt("Double tap to show full details. Long press to copy.")
            : gt("Long press to copy.")
        }
        accessibilityState={canExpand ? { expanded: isExpanded } : undefined}
        onPress={() => {
          if (!canExpand) return;
          void Haptics.selectionAsync();
          env.onWillToggleRow(props.anchorRowKey);
          feed.expansion.setOpen(detailKey, !isExpanded);
          if (props.standInGroupId) feed.expansion.setOpen(props.standInGroupId, !isExpanded);
        }}
        onLongPress={() => {
          copyTextWithHaptic(toolCopyText(item, label), {
            target: "thread-work-row",
            feedback: "selection",
          });
          setCopiedItemId(item.id);
        }}
      >
        {props.isLive && !isExpanded ? (
          <ShimmeringWorkContent
            icon={workShimmerIcon(iconKind)}
            iconSubtleColor={env.iconSubtleColor}
            label={label}
            showIcon
          />
        ) : (
          <>
            <WorkLogIconSlot>
              <WorkToolIcon
                kind={iconKind}
                color={env.iconSubtleColor}
                colorClassName={hasFailed ? "accent-danger-foreground/40" : undefined}
              />
            </WorkLogIconSlot>
            <WorkLogLabel>{label}</WorkLogLabel>
          </>
        )}
        <View className="relative shrink-0 flex-row items-center gap-px">
          {hasFailed && iconKind === "solus" ? (
            <View
              className="h-4 w-4 items-center justify-center"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <SymbolView
                name="xmark"
                size={11}
                tintColorClassName="accent-danger-foreground/40"
                type="monochrome"
              />
            </View>
          ) : null}
          <View className="h-4 w-4 items-center justify-center">
            {canExpand ? (
              <ThreadDisclosureChevron
                expanded={isExpanded}
                collapsedDirection="down"
                size={11}
                tintColor={env.iconSubtleColor}
              />
            ) : null}
          </View>
          {copiedItemId === item.id ? (
            <View
              pointerEvents="none"
              className="absolute bottom-0 right-4 top-0 justify-center bg-screen pl-2 pr-1"
            >
              <Text className="font-t3-medium text-3xs text-adaptive-emerald-600-400">
                <T>Copied</T>
              </Text>
            </View>
          ) : null}
        </View>
      </WorkLogPressable>
      {isExpanded ? <WorkToolDetail item={item} env={env} /> : null}
    </Animated.View>
  );
});
