import type { ConversationFeed } from "@solus-mobile/features/conversation/feed/conversation-feed";
import type { FeedExpansion } from "@solus-mobile/features/conversation/feed/feed-expansion";
import type { ToolGroupDetailsRow as ToolGroupDetailsFeedRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import type { ToolItem } from "@solus-mobile/features/conversation/lib/tool-item";
import { useTranscriptItems } from "@solus-mobile/features/threads/use-transcript-items";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import {
  memo,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import {
  resolveThreadWorkGroupInitialScroll,
  type ThreadWorkGroupScrollPosition,
} from "../thread-feed-scroll-position";
import { WorkLogBlock } from "../work-log-layout";
import { useFeedRowScope } from "./feed-row-scope";
import type { WorkRowEnvironment } from "./work-environment";
import {
  toolDetailKey,
  WORK_GROUP_MAX_HEIGHT,
  WORK_ROW_GAP,
  workLogRowsHeight,
} from "./work-sizing";
import { WorkToolLine } from "./work-tool-line";

const EDGE_FADE_HEIGHT = 12;
const MAINTAIN_SCROLL_AT_END = { animated: false, on: { dataAppend: true } } as const;

const scrollPositionsByFeed = new WeakMap<
  ConversationFeed,
  Map<string, ThreadWorkGroupScrollPosition>
>();

function scrollPositionsOf(feed: ConversationFeed): Map<string, ThreadWorkGroupScrollPosition> {
  let positions = scrollPositionsByFeed.get(feed);
  if (!positions) {
    positions = new Map();
    scrollPositionsByFeed.set(feed, positions);
  }
  return positions;
}

function useOpenToolDetails(expansion: FeedExpansion, itemIds: readonly string[]): string {
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = itemIds.map((itemId) => expansion.subscribeKey(toolDetailKey(itemId), listener));
      return () => {
        for (const stop of stops) stop();
      };
    },
    [expansion, itemIds],
  );
  const read = useCallback(
    () => itemIds.filter((itemId) => expansion.isOpen(toolDetailKey(itemId))).join("\n"),
    [expansion, itemIds],
  );
  return useSyncExternalStore(subscribe, read, read);
}

function EdgeFade(props: { readonly color: string; readonly direction: "up" | "down" }) {
  const gradientId = `work-group-fade-${useId().replaceAll(":", "")}`;
  return (
    <Svg width="100%" height="100%">
      <Defs>
        <LinearGradient id={gradientId} x1="0%" x2="0%" y1="0%" y2="100%">
          <Stop
            offset={0}
            stopColor={props.color}
            stopOpacity={props.direction === "down" ? 1 : 0}
          />
          <Stop
            offset={1}
            stopColor={props.color}
            stopOpacity={props.direction === "down" ? 0 : 1}
          />
        </LinearGradient>
      </Defs>
      <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
    </Svg>
  );
}

function toolKey(tool: ToolItem): string {
  return tool.id;
}

export const ToolGroupDetailsRow = memo(function ToolGroupDetailsRow(props: {
  readonly row: ToolGroupDetailsFeedRow;
  readonly env: WorkRowEnvironment;
}) {
  const { row, env } = props;
  const { feed, items } = useFeedRowScope();
  const groupItems = useTranscriptItems(items, row.itemIds);
  const tools = useMemo(
    () => groupItems.filter((item): item is ToolItem => item.kind === "tool"),
    [groupItems],
  );
  const openDetails = useOpenToolDetails(feed.expansion, row.itemIds);
  const { estimatedRowHeight, fixedRowHeight, textSizeKey } = env.rowSizing;
  const scrollPositions = scrollPositionsOf(feed);
  const savedPosition = scrollPositions.get(row.groupId);
  const initialPosition = tools.some((tool) => tool.id === savedPosition?.rowId)
    ? savedPosition
    : undefined;
  const initialScrollIndex = resolveThreadWorkGroupInitialScroll(tools, initialPosition);
  const listRef = useRef<LegendListRef>(null);
  const previousTextSize = useRef(textSizeKey);
  useLayoutEffect(() => {
    if (previousTextSize.current === textSizeKey) return;
    previousTextSize.current = textSizeKey;
    listRef.current?.clearCaches({ mode: "sizes" });
  }, [textSizeKey]);
  const isLoaded = useRef(false);
  const [contentHeight, setContentHeight] = useState(() =>
    workLogRowsHeight(row.itemIds.length, estimatedRowHeight),
  );
  const height = Math.min(contentHeight, WORK_GROUP_MAX_HEIGHT);
  const scrollOffset = useSharedValue(initialPosition?.scrollOffset ?? 0);
  const sharedValues = useMemo(() => ({ scrollOffset }), [scrollOffset]);

  const topFadeStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, scrollOffset.value) / EDGE_FADE_HEIGHT),
  }));
  const bottomFadeStyle = useAnimatedStyle(() => ({
    opacity: Math.min(
      1,
      Math.max(0, contentHeight - height - scrollOffset.value) / EDGE_FADE_HEIGHT,
    ),
  }));
  const handleMetricsChange = () => {
    const metrics = listRef.current?.getState();
    if (!metrics) return;
    setContentHeight(Math.max(1, metrics.contentLength));
    if (!isLoaded.current) return;
    const position = listRef.current?.anchorVisibleContent({ hold: false });
    if (!position) return;
    scrollPositions.set(row.groupId, {
      rowId: position.key,
      offsetWithinRow: position.offset,
      scrollOffset: metrics.scroll,
    });
  };
  const handleReady = () => {
    isLoaded.current = true;
    handleMetricsChange();
  };
  useLayoutEffect(() => {
    const state = listRef.current?.getState();
    if (!state) return;
    handleMetricsChange();
    const stops = [
      state.listen("totalSize", handleMetricsChange),
      state.listen("footerSize", handleMetricsChange),
      state.listen("headerSize", handleMetricsChange),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [handleMetricsChange]);

  const lineState = useMemo(
    () => ({ env, openDetails, liveItemId: row.liveItemId }),
    [env, openDetails, row.liveItemId],
  );
  const lastIndex = tools.length - 1;
  const getFixedItemSize = (tool: ToolItem, index: number) =>
    fixedRowHeight === undefined || feed.expansion.isOpen(toolDetailKey(tool.id))
      ? undefined
      : fixedRowHeight + (index < lastIndex ? WORK_ROW_GAP : 0);
  const renderItem = ({ item, index }: { item: ToolItem; index: number }) => (
    <View className={index < lastIndex ? "pb-px" : undefined}>
      <WorkToolLine
        item={item}
        env={env}
        anchorRowKey={row.key}
        isLive={item.id === row.liveItemId}
      />
    </View>
  );

  if (tools.length === 0) return null;
  return (
    <WorkLogBlock continues={row.continuesWorkLog}>
      <View style={{ height, overflow: "hidden" }}>
        <AnimatedLegendList
          ref={listRef}
          data={tools}
          dataKey={row.groupId}
          keyExtractor={toolKey}
          estimatedItemSize={estimatedRowHeight + WORK_ROW_GAP}
          getFixedItemSize={getFixedItemSize}
          initialScrollIndex={initialScrollIndex}
          recycleItems={false}
          extraData={lineState}
          renderItem={renderItem}
          sharedValues={sharedValues}
          onReady={handleReady}
          onScroll={handleMetricsChange}
          onLayout={handleMetricsChange}
          maintainScrollAtEnd={MAINTAIN_SCROLL_AT_END}
          maintainScrollAtEndThreshold={1 / Math.max(1, height)}
          maintainVisibleContentPosition
          nestedScrollEnabled
          directionalLockEnabled
          showsVerticalScrollIndicator
          scrollsToTop={false}
          bounces={false}
          keyboardShouldPersistTaps="handled"
          style={{ height }}
        />
        <Animated.View
          pointerEvents="none"
          className="absolute inset-x-0 top-0"
          style={[{ height: EDGE_FADE_HEIGHT }, topFadeStyle]}
        >
          <EdgeFade color={env.screenColor} direction="down" />
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          className="absolute inset-x-0 bottom-0"
          style={[{ height: EDGE_FADE_HEIGHT }, bottomFadeStyle]}
        >
          <EdgeFade color={env.screenColor} direction="up" />
        </Animated.View>
      </View>
    </WorkLogBlock>
  );
});
