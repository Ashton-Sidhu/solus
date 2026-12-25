import type { LegendListRef } from "@legendapp/list/react-native";
import { HISTORY_PREFETCH_SCREENS } from "@solus/client-core/session-history-page";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { setListScrolling } from "../../lib/list-scroll-activity";
import type { FeedHistoryControls } from "./rows/feed-list-parts";

export function useFeedHistory(
  history: FeedHistoryControls | undefined,
  threadKey: string,
  listRef: RefObject<LegendListRef | null>,
  viewportHeight: number,
) {
  const scrolling = useRef(false);
  const pending = useRef<string | null>(null);
  const latency = useRef(350);
  const sample = useRef<{ y: number; at: number } | null>(null);
  const release = useRef<number | null>(null);

  const gestures = useMemo(() => {
    const begin = () => {
      if (release.current !== null) cancelAnimationFrame(release.current);
      release.current = null;
      setListScrolling(true, scrolling);
      scrolling.current = true;
    };
    const end = () => {
      if (release.current !== null) return;
      release.current = requestAnimationFrame(() => {
        release.current = null;
        scrolling.current = false;
        setListScrolling(false, scrolling);
        sample.current = null;
      });
    };
    const fill = (y: number, speed: number) => {
      const cursor = history?.historyCursor;
      const list = listRef.current;
      if (!history || !cursor || !list || pending.current || viewportHeight <= 0) return;
      const distance = Math.min(5 * viewportHeight, HISTORY_PREFETCH_SCREENS * viewportHeight + speed * latency.current);
      if (y > distance) return;
      pending.current = cursor;
      const started = performance.now();
      void history.onLoadEarlier(() => {
        if (listRef.current !== list || pending.current !== cursor) return;
        const state = list.getState();
        if (!state.isFollowingEnd && !scrolling.current) list.anchorVisibleContent();
      }).finally(() => {
        if (pending.current !== cursor) return;
        latency.current = Math.min(2000, (latency.current + performance.now() - started) / 2);
        pending.current = null;
      });
    };
    const onScroll = (y: number) => {
      const previous = sample.current;
      const at = performance.now();
      sample.current = { y, at };
      if (!previous || y >= previous.y) return;
      fill(y, (previous.y - y) / Math.max(8, at - previous.at));
    };
    const drag = (y: number) => {
      sample.current = { y, at: performance.now() };
      begin();
    };
    return { fill, handlers: { onScroll, onScrollBeginDrag: drag, onScrollEndDrag: end, onMomentumScrollBegin: begin, onMomentumScrollEnd: end } };
  }, [history, listRef, viewportHeight]);

  useEffect(() => () => {
    if (release.current !== null) cancelAnimationFrame(release.current);
    release.current = null;
    scrolling.current = false;
    setListScrolling(false, scrolling);
    pending.current = null;
    sample.current = null;
  }, [threadKey]);

  useEffect(() => {
    if (!history) return;
    const list = listRef.current;
    if (!list) return;
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const state = list.getState();
        if (state.scrollLength > 0) gestures.fill(state.isFollowingEnd ? state.contentLength - state.scrollLength : state.scroll, 0);
      });
    };
    check();
    const stop = list.getState().listen("totalSize", check);
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, [gestures, history, threadKey, listRef]);
  return gestures.handlers;
}
