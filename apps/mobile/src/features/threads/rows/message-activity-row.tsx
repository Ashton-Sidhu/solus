import type { FeedExpansion } from "@solus-mobile/features/conversation/feed/feed-expansion";
import { useFeedOpen } from "@solus-mobile/features/conversation/feed/use-feed";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View, type ColorValue } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";
import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { useDeadlinePassed } from "../../../lib/clock";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { ThreadDisclosureChevron, THREAD_DISCLOSURE_TRANSITION_MS } from "../thread-work-log";
import {
  WorkLogBlock,
  WorkLogIconSlot,
  WorkLogLabel,
  WorkLogPressable,
  WorkLogRows,
} from "../work-log-layout";
import { useFeedRowScope } from "./feed-row-scope";
import { isFreshMessage } from "./message-environment";

const COPY_FEEDBACK_DURATION_MS = 1200;
const LAYOUT_TRANSITION = LinearTransition.duration(THREAD_DISCLOSURE_TRANSITION_MS);
const DETAIL_ENTER_TRANSITION = FadeIn.duration(140);
const DETAIL_EXIT_TRANSITION = FadeOut.duration(120);
const ROW_ENTER_TRANSITION = FadeIn.duration(200);

export function MessageActivityRow(props: {
  readonly expansion: FeedExpansion;
  readonly expansionKey: string;
  readonly icon: AppSymbolName;
  readonly iconColor: ColorValue;
  readonly label: string;
  readonly bodyText?: boolean;
  readonly detail: string | null;
  readonly isFailed: boolean;
  readonly timestamp: number | undefined;
}) {
  const gt = useGT();
  const scope = useFeedRowScope();
  const { expansion, expansionKey, label, detail, isFailed } = props;
  const canExpand = detail !== null;
  const expanded = useFeedOpen(expansion, expansionKey) && canExpand;
  const [copiedAtMs, setCopiedAtMs] = useState<number | null>(null);
  const feedbackEnded = useDeadlinePassed(
    copiedAtMs === null ? null : copiedAtMs + COPY_FEEDBACK_DURATION_MS,
  );
  const copied = copiedAtMs !== null && !feedbackEnded;
  return (
    <WorkLogBlock>
      <WorkLogRows>
        <Animated.View
          layout={LAYOUT_TRANSITION}
          className="overflow-hidden"
          {...(isFreshMessage(props.timestamp, scope) ? { entering: ROW_ENTER_TRANSITION } : {})}
        >
          <WorkLogPressable
            accessibilityRole={canExpand ? "button" : undefined}
            accessibilityLabel={
              isFailed ? gt("{preview}, tool call failed", { preview: label }) : label
            }
            accessibilityHint={
              canExpand
                ? expanded
                  ? gt("Double tap to hide full details. Long press to copy.")
                  : gt("Double tap to show full details. Long press to copy.")
                : gt("Long press to copy.")
            }
            accessibilityState={canExpand ? { expanded } : undefined}
            onPress={() => {
              if (!canExpand) return;
              void Haptics.selectionAsync();
              expansion.toggle(expansionKey);
            }}
            onLongPress={() => {
              copyTextWithHaptic(detail !== null && detail !== label ? `${label}\n${detail}` : label, {
                target: "thread-work-row",
                feedback: "selection",
              });
              setCopiedAtMs(Date.now());
            }}
          >
            <WorkLogIconSlot>
              <SymbolView
                name={props.icon}
                size={14}
                weight="medium"
                {...(isFailed
                  ? { tintColorClassName: "accent-danger-foreground/40" }
                  : { tintColor: props.iconColor })}
                type="monochrome"
              />
            </WorkLogIconSlot>
            <WorkLogLabel textRole={props.bodyText ? "body" : "footnote"}>{label}</WorkLogLabel>
            <View className="relative shrink-0 flex-row items-center gap-px">
              <View className="h-4 w-4 items-center justify-center">
                {canExpand ? (
                  <ThreadDisclosureChevron
                    expanded={expanded}
                    collapsedDirection="down"
                    size={11}
                    tintColor={props.iconColor}
                  />
                ) : null}
              </View>
              {copied ? (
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
          {expanded ? (
            <Animated.View
              entering={DETAIL_ENTER_TRANSITION}
              exiting={DETAIL_EXIT_TRANSITION}
              layout={LAYOUT_TRANSITION}
              className="pb-1 pt-0.5"
            >
              <ScrollView
                nestedScrollEnabled
                directionalLockEnabled
                showsVerticalScrollIndicator
                className="max-h-60"
                contentContainerStyle={{ paddingRight: 8 }}
              >
                <Text
                  selectable
                  textRole={props.bodyText ? "body" : "caption"}
                  className="font-mono leading-normal text-foreground-muted"
                >
                  {detail}
                </Text>
              </ScrollView>
            </Animated.View>
          ) : null}
        </Animated.View>
      </WorkLogRows>
    </WorkLogBlock>
  );
}
