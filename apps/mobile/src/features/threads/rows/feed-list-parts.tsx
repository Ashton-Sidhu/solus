import { useViewabilityAmount, type LegendListRef } from "@legendapp/list/react-native";
import { useGT, useLocale } from "gt-react-native";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentPropsWithRef,
  type ReactNode,
} from "react";
import { View } from "react-native";
import Animated from "react-native-reanimated";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { NativeScrollViewMarker } from "../../../native/NativeScrollViewMarker";
import { THREAD_DISCLOSURE_TRANSITION_MS } from "../thread-work-log";
import { useFeedRowScope } from "./feed-row-scope";
import { ThreadMediaRetainContext, ThreadMediaVisibleContext } from "../ThreadMarkdownVideo";

export interface FeedHistoryControls {
  readonly ready: boolean;
  readonly historyCursor?: string | null;
  readonly hasMoreHistory: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onLoadEarlier: (beforeInsert?: () => void) => Promise<void>;
  readonly onLoadThrough: (entryId: string) => void;
  readonly gapOrdinal: number | null;
  readonly onLoadGap: () => Promise<unknown>;
}

export interface DisclosureLayout {
  readonly positions: ReadonlyMap<string, number>;
  readonly anchorIndex: number;
  readonly anchorToEnd: number;
  readonly list: LegendListRef;
  readonly playing: boolean;
}

export const DISCLOSURE_DETAIL_DELAY_MS = 135;
export const DISCLOSURE_DETAIL_FADE_MS = 70;
const unsubscribeNothing = () => {};

export function feedContentEnd(state: ReturnType<LegendListRef["getState"]>): number | undefined {
  const last = state.data.length - 1;
  if (last < 0) return undefined;
  const position = state.positionAtIndex(last);
  return position === undefined ? undefined : position + state.sizeAtIndex(last);
}

export function DisclosureRow(props: {
  readonly itemKey: string;
  readonly index: number;
  readonly layout: DisclosureLayout | null;
  readonly children: ReactNode;
}) {
  const { itemKey, layout } = props;
  const previous = layout?.positions.get(itemKey);
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!layout || layout.playing || previous === undefined) return unsubscribeNothing;
      const state = layout.list.getState();
      const stops = [
        state.listenToPosition(itemKey, notify),
        state.listen("totalSize", notify),
        state.listen("isAtEnd", notify),
        state.listen("isFollowingEnd", notify),
      ];
      return () => {
        for (const stop of stops) stop();
      };
    },
    [itemKey, layout, previous],
  );
  const getOffset = () => {
    if (!layout || layout.playing || previous === undefined) return 0;
    const state = layout.list.getState();
    const position = state.positionAtIndex(props.index);
    if (position === undefined) return 0;
    if (state.isFollowingEnd || state.isAtEnd) {
      const end = feedContentEnd(state);
      return end === undefined ? 0 : previous - layout.anchorToEnd - (position - end);
    }
    if (previous <= 0) return 0;
    const anchor = state.positionAtIndex(layout.anchorIndex);
    return anchor === undefined ? 0 : previous - (position - anchor);
  };
  const offset = useSyncExternalStore(subscribe, getOffset, getOffset);
  const entering = !!layout && previous === undefined;
  return (
    <Animated.View
      collapsable={false}
      style={
        layout
          ? {
              opacity: entering && !layout.playing ? 0 : 1,
              transform: [{ translateY: offset }],
              transitionProperty: layout.playing ? (entering ? "opacity" : "transform") : "none",
              transitionDuration: entering ? DISCLOSURE_DETAIL_FADE_MS : THREAD_DISCLOSURE_TRANSITION_MS,
              transitionDelay: entering ? DISCLOSURE_DETAIL_DELAY_MS : 0,
              transitionTimingFunction: "ease-out",
            }
          : undefined
      }
    >
      {props.children}
    </Animated.View>
  );
}

export function FeedScrollView(props: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  return (
    <NativeScrollViewMarker style={{ flex: 1 }}>
      <Animated.ScrollView {...props} />
    </NativeScrollViewMarker>
  );
}

export function FeedMediaVisibility(props: {
  readonly rowKey: string;
  readonly setRetainedRowKey: (update: (current: string | null) => string | null) => void;
  readonly children: ReactNode;
}) {
  const { rowKey, setRetainedRowKey } = props;
  const [visible, setVisible] = useState(false);
  useViewabilityAmount(useCallback((token) => setVisible(token.sizeVisible > 0), []));
  const retain = useCallback(
    (retained: boolean) =>
      setRetainedRowKey((current) => (retained ? rowKey : current === rowKey ? null : current)),
    [rowKey, setRetainedRowKey],
  );
  return (
    <ThreadMediaRetainContext value={retain}>
      <ThreadMediaVisibleContext value={visible}>{props.children}</ThreadMediaVisibleContext>
    </ThreadMediaRetainContext>
  );
}

export function FeedPlaceholder(props: {
  readonly bottomInset: number;
  readonly detail: string;
  readonly horizontalPadding: number;
  readonly title: string;
  readonly topInset: number;
}) {
  return (
    <View
      style={{
        flex: 1,
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingTop: props.topInset,
        paddingBottom: props.bottomInset,
        paddingHorizontal: props.horizontalPadding + 24,
      }}
    >
      <View className="max-w-[320px] items-center gap-2">
        <Text className="text-center font-t3-bold text-lg text-foreground">{props.title}</Text>
        <Text className="text-center text-sm leading-normal text-foreground-secondary">
          {props.detail}
        </Text>
      </View>
    </View>
  );
}

export function FeedGapControl(props: { readonly onLoad: () => Promise<unknown> }) {
  const gt = useGT();
  const [loading, setLoading] = useState(false);
  return (
    <View className="mb-3 items-center px-2">
      <Button
        label={gt("Load skipped activity")}
        tone="secondary"
        accessibilityLabel={gt("Load skipped activity")}
        disabled={loading}
        onPress={() => {
          setLoading(true);
          void props.onLoad().finally(() => setLoading(false));
        }}
        icon="ellipsis"
        loading={loading}
      />
    </View>
  );
}

function HistoryProgress({ loading }: { loading: boolean }) {
  const gt = useGT();
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    if (!loading) {
      setDelayed(false);
      return;
    }
    const timer = setTimeout(() => setDelayed(true), 250);
    return () => clearTimeout(timer);
  }, [loading]);

  return (
    <View className="mb-3 min-h-[44px] items-center justify-center android:min-h-[48px]">
      {loading && delayed ? <AppActivityIndicator size="small" accessibilityLabel={gt("Loading…")} /> : null}
    </View>
  );
}

export function FeedHistoryHeader(props: {
  readonly paged: boolean;
  readonly history?: FeedHistoryControls;
  readonly firstPromptId: string | null;
  readonly origin: ReactNode;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { items } = useFeedRowScope();
  const { paged, history, firstPromptId, origin } = props;
  // Defer the date so it doesn't flash above the old first row during a prepend.
  const showStart = useDeferredValue(paged && !history?.hasMoreHistory);

  if (!history?.error) {
    if (!paged) return origin;
    if (history?.hasMoreHistory || !showStart) return <HistoryProgress loading={history?.loading === true} />;
    const first = firstPromptId ? items.item(firstPromptId) : null;
    const date = first?.kind === "user" && first.timestamp ? new Date(first.timestamp) : null;
    // Native list anchoring accounts for prepended rows, but not a shrinking header.
    return (
      <View className="min-h-[56px] justify-center android:min-h-[60px]">
        {origin ?? (
          <Text className="mb-3 text-center text-xs text-foreground-muted">
            {date?.toLocaleDateString(locale, { dateStyle: "long" })}
          </Text>
        )}
      </View>
    );
  }
  return (
    <View className="mb-3 items-center gap-1.5 px-2">
      {history.hasMoreHistory ? (
        <View className="self-center">
          <Button
            label={gt("Try again")}
            tone="text"
            onPress={() => history.onLoadEarlier()}
            icon="chevron.up"
          />
        </View>
      ) : null}
      {history.error !== null ? (
        <Text accessibilityRole="alert" className="text-center text-xs text-danger-foreground">
          {history.error}
        </Text>
      ) : null}
    </View>
  );
}
