import type { LegendListRef } from "@legendapp/list/react-native";
import { useEffect, useMemo, useRef, useCallback, type RefObject } from "react";
import { setListScrolling } from "../../lib/list-scroll-activity";
import type { FeedHistoryControls } from "./rows/feed-list-parts";

export function useFeedHistory(
  history: FeedHistoryControls | undefined,
  threadKey: string,
  listRef: RefObject<LegendListRef | null>,
  viewportHeight: number,
) {
  const fill = history?.fillOpeningHistory;
  const cursor = history?.historyCursor;
  const dragStart = useRef<number | null>(null);
  const scrolling = useRef(false);
  const resumeInsert = useRef<(() => void) | null>(null);
  const releaseFrame = useRef<number | null>(null);
  const beforeInsert = useCallback(async () => {
    if (scrolling.current) await new Promise<void>((resolve) => { resumeInsert.current = resolve });
  }, []);
  const gestures = useMemo(() => {
    const begin = () => {
      setListScrolling(true, scrolling);
      if (releaseFrame.current !== null) cancelAnimationFrame(releaseFrame.current);
      releaseFrame.current = null;
      scrolling.current = true;
    };
    const drag = (y: number) => {
      dragStart.current = history ? y : null;
      begin();
    };
    const onScroll = (y: number) => {
      const start = dragStart.current;
      if (start === null || !history || y >= start || y > viewportHeight / 2) return;
      dragStart.current = null;
      if (history.hasOpeningPage && fill) void fill(beforeInsert);
      else history.onLoadEarlier(beforeInsert);
    };
    const end = () => {
      if (!scrolling.current || releaseFrame.current !== null) return;
      releaseFrame.current = requestAnimationFrame(() => {
        releaseFrame.current = null;
        scrolling.current = false;
        setListScrolling(false, scrolling);
        dragStart.current = null;
        resumeInsert.current?.();
        resumeInsert.current = null;
      });
    };
    return { onScroll, onScrollBeginDrag: drag, onScrollEndDrag: end, onMomentumScrollBegin: begin, onMomentumScrollEnd: end };
  }, [history, fill, viewportHeight, beforeInsert]);
  useEffect(() => () => {
    if (releaseFrame.current !== null) cancelAnimationFrame(releaseFrame.current);
    releaseFrame.current = null;
    scrolling.current = false;
    setListScrolling(false, scrolling);
    dragStart.current = null;
    resumeInsert.current?.();
    resumeInsert.current = null;
  }, [threadKey]);
  useEffect(() => {
    if (!fill || !cursor) return;
    const frame = requestAnimationFrame(() => {
      const state = listRef.current?.getState();
      if (state && state.scrollLength > 0 && state.contentLength <= state.scrollLength + 2) {
        void fill(beforeInsert);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [fill, cursor, threadKey, listRef, viewportHeight, beforeInsert]);
  return gestures;
}
