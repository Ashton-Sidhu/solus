import type { LegendListRef } from "@legendapp/list/react-native";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { setListScrolling } from "../../lib/list-scroll-activity";

function nearStart(state: ReturnType<LegendListRef["getState"]>) {
  return state.scroll <= state.scrollLength / 2;
}

export function useOpeningHistoryFill(
  fill: ((beforeInsert: () => Promise<void>) => Promise<void>) | undefined,
  cursor: string | null | undefined,
  hasOpeningPage: boolean,
  threadKey: string,
  listRef: RefObject<LegendListRef | null>,
  viewportHeight: number,
) {
  const [requested, setRequested] = useState<{ threadKey: string; cursor: string } | null>(null);
  const dragStart = useRef<number | null>(null);
  const scrolling = useRef(false);
  const resumeInsert = useRef<(() => void) | null>(null);
  const releaseFrame = useRef<number | null>(null);
  const gestures = useMemo(() => {
    const begin = () => {
      setListScrolling(true, scrolling);
      if (releaseFrame.current !== null) cancelAnimationFrame(releaseFrame.current);
      releaseFrame.current = null;
      scrolling.current = true;
    };
    const drag = () => {
      dragStart.current = cursor ? listRef.current?.getState().scroll ?? null : null;
      begin();
    };
    const end = () => {
      if (!scrolling.current || releaseFrame.current !== null) return;
      releaseFrame.current = requestAnimationFrame(() => {
        releaseFrame.current = null;
        scrolling.current = false;
        setListScrolling(false, scrolling);
        const start = dragStart.current;
        dragStart.current = null;
        const state = listRef.current?.getState();
        if (cursor && start !== null && state && state.scroll < start && nearStart(state)) {
          setRequested({ threadKey, cursor });
        }
        resumeInsert.current?.();
        resumeInsert.current = null;
      });
    };
    return { onScrollBeginDrag: drag, onScrollEndDrag: end, onMomentumScrollBegin: begin, onMomentumScrollEnd: end };
  }, [cursor, threadKey, listRef]);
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
    const insert = () => void fill(async () => {
      if (scrolling.current) await new Promise<void>(resolve => { resumeInsert.current = resolve });
    });
    let idle: number | undefined;
    const frame = requestAnimationFrame(() => {
      const state = listRef.current?.getState();
      if (!state || state.scrollLength <= 0) return;
      if (state.contentLength <= state.scrollLength + 2) return insert();
      if (requested?.threadKey !== threadKey || requested.cursor !== cursor || !nearStart(state)) return;
      if (hasOpeningPage) return insert();
      idle = requestIdleCallback(() => {
        const latest = listRef.current?.getState();
        if (latest && nearStart(latest)) insert();
      }, { timeout: 2000 });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [fill, cursor, hasOpeningPage, threadKey, requested, listRef, viewportHeight]);
  return gestures;
}
