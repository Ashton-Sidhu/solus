import type { LegendListRef } from "@legendapp/list/react-native";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";
import { useGenericKeyboardHandler, type NativeEvent } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  ReduceMotion,
  scrollTo,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import type { SessionFeedProps } from "./SessionFeed";
import { useOpeningHistoryFill } from "./use-opening-history-fill";

export function useFeedScroll(props: SessionFeedProps, layout: {
  readonly feedSessionKey: string;
  readonly startedAsDraft: boolean;
  readonly hasRows: boolean;
  readonly reduceMotion: boolean;
  readonly viewportHeight: number;
  readonly topInset: number;
}) {
  const { feedSessionKey, startedAsDraft, hasRows, reduceMotion, viewportHeight, topInset } = layout;
  const {
    listRef, onIsAtEndChange, onHeaderMaterialVisibilityChange, contentInsetEndAdjustment, submissionMotion,
  } = props;
  const headerMaterialVisibleRef = useRef(false);
  const attachList = useCallback((list: LegendListRef | null) => {
    listRef.current = list;
    if (!list) return;
    const bottom = contentInsetEndAdjustment.get();
    if (bottom > 0) list.reportContentInset({ bottom });
  }, [listRef, contentInsetEndAdjustment]);
  const scrollRef = useAnimatedRef<React.ElementRef<typeof Animated.ScrollView>>();
  const contentHeight = useSharedValue(0);
  const onContentSizeChange = useCallback((_width: number, height: number) => {
    contentHeight.set(height);
  }, [contentHeight]);
  const followKeyboard = (event: NativeEvent) => {
    "worklet";
    const motion = submissionMotion.value;
    if (!motion || !contentHeight.value || !viewportHeight) return;
    if (reduceMotion && event.height > 0) return;
    const remaining = event.height === 0 ? 0 : Math.max(0, event.progress);
    if (remaining >= motion.remaining && remaining > 0) return;
    const end = Math.max(-topInset, contentHeight.value + contentInsetEndAdjustment.value - viewportHeight);
    const offset = remaining === 0 ? end : end + (motion.offset - end) * (remaining / motion.remaining);
    submissionMotion.value = { offset, remaining };
    if (offset !== motion.offset) scrollTo(scrollRef, 0, offset, false);
  };
  useGenericKeyboardHandler(
    { onMove: followKeyboard, onEnd: followKeyboard },
    [submissionMotion, contentHeight, contentInsetEndAdjustment, viewportHeight, topInset, reduceMotion, scrollRef],
  );

  const reportHeaderMaterialVisibility = (visible: boolean) => {
    if (headerMaterialVisibleRef.current === visible) return;
    headerMaterialVisibleRef.current = visible;
    onHeaderMaterialVisibilityChange?.(visible);
  };
  const [loadedListKey, setLoadedListKey] = useState<string | null>(null);
  const [landedListKey, setLandedListKey] = useState<string | null>(null);
  const composerInsetReady = props.composerInsetReady !== false;
  const settling =
    !startedAsDraft &&
    props.anchorMessageId === null &&
    hasRows &&
    landedListKey !== feedSessionKey;
  const canScrollBack = useCallback(() => {
    const state = listRef.current?.getState();
    return !!state && state.scrollLength > 0 && state.contentLength > state.scrollLength + 2;
  }, [listRef]);
  const openingCursor = props.historyControls?.hasMoreHistory && !props.historyControls.error && !props.jumpToMessageId
    ? props.historyControls.historyCursor : null;
  const openingGestures = useOpeningHistoryFill(
    loadedListKey === feedSessionKey && openingCursor ? props.historyControls?.fillOpeningHistory : undefined,
    props.historyControls?.historyCursor,
    props.historyControls?.hasOpeningPage === true,
    feedSessionKey,
    canScrollBack,
  );
  const landingFallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishOpening = useCallback(() => {
    if (landingFallback.current !== null) {
      clearTimeout(landingFallback.current);
      landingFallback.current = null;
    }
    setLandedListKey(feedSessionKey);
  }, [feedSessionKey]);
  const lastAtEnd = useRef<boolean | null>(null);
  const reportMetrics = useCallback((ready: boolean) => {
    if (!ready || !composerInsetReady || props.pauseEndFollow) return;
    const state = listRef.current?.getState();
    if (!state) return;
    if (settling && openingCursor && !canScrollBack()) return;
    if (
      landedListKey !== feedSessionKey &&
      (!settling || state.distanceFromEnd <= 2 || !state.isFollowingEnd || props.jumpToMessageId)
    ) {
      finishOpening();
    }
    const atEnd = state.isAtEnd || state.isFollowingEnd;
    if (!settling && lastAtEnd.current !== atEnd) {
      lastAtEnd.current = atEnd;
      onIsAtEndChange?.(atEnd);
    }
  }, [
    composerInsetReady, props.pauseEndFollow, listRef, landedListKey, feedSessionKey,
    settling, openingCursor, canScrollBack, props.jumpToMessageId, finishOpening, onIsAtEndChange,
  ]);
  useLayoutEffect(() => {
    if (settling && loadedListKey === feedSessionKey && composerInsetReady && !props.pauseEndFollow) {
      const list = listRef.current;
      const state = list?.getState();
      if (state && state.distanceFromEnd > 2 && !props.jumpToMessageId) {
        void list?.scrollToEnd({ animated: false });
      }
      reportMetrics(true);
    }
  }, [
    settling, loadedListKey, feedSessionKey, composerInsetReady, listRef,
    props.jumpToMessageId, props.pauseEndFollow, reportMetrics,
  ]);
  const firstPromptPending = startedAsDraft && !hasRows && !reduceMotion;
  const feedRevealStyle = useAnimatedStyle(
    () => ({
      transform: [
        {
          translateY: firstPromptPending
            ? 20
            : withTiming(0, {
                duration: 220,
                easing: Easing.out(Easing.cubic),
                reduceMotion: ReduceMotion.System,
              }),
        },
      ],
      opacity: settling
        ? 0
        : withTiming(1, {
            duration: reduceMotion ? 0 : 150,
            easing: Easing.bezier(0, 0, 0.2, 1),
            reduceMotion: ReduceMotion.System,
          }),
    }),
    [settling, reduceMotion, firstPromptPending],
  );
  const handleMetricsChange = useCallback(
    () => reportMetrics(loadedListKey === feedSessionKey),
    [reportMetrics, loadedListKey, feedSessionKey],
  );
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    reportHeaderMaterialVisibility(event.nativeEvent.contentOffset.y + topInset > 6);
    if (settling) handleMetricsChange();
  };
  useLayoutEffect(() => {
    const state = listRef.current?.getState();
    if (!state) return;
    handleMetricsChange();
    const stops = [
      state.listen("isAtEnd", handleMetricsChange),
      state.listen("isFollowingEnd", handleMetricsChange),
    ];
    if (settling) {
      stops.push(
        state.listen("totalSize", handleMetricsChange),
        state.listen("footerSize", handleMetricsChange),
        state.listen("headerSize", handleMetricsChange),
      );
    }
    return () => {
      for (const stop of stops) stop();
    };
  }, [listRef, handleMetricsChange, settling, props.contentPresentation.kind]);

  useLayoutEffect(() => () => {
    if (landingFallback.current !== null) clearTimeout(landingFallback.current);
  }, [feedSessionKey]);
  const onReady = () => {
    if (!hasRows && !startedAsDraft) return;
    setLoadedListKey(feedSessionKey);
    if (!settling) {
      finishOpening();
      reportMetrics(true);
      return;
    }
    if (landingFallback.current !== null) clearTimeout(landingFallback.current);
    landingFallback.current = setTimeout(() => finishOpening(), 180);
    reportMetrics(true);
  };
  return {
    previewsReady: !settling || loadedListKey === feedSessionKey,
    feedRevealStyle,
    loadedListKey,
    listProps: {
      ref: attachList,
      refScrollView: scrollRef,
      onContentSizeChange,
      onReady,
      onLayout: handleMetricsChange,
      onScroll: handleScroll,
      ...openingGestures,
      onScrollBeginDrag: () => {
        props.onUserDrag();
        openingGestures.onScrollBeginDrag();
      },
    },
  };
}
