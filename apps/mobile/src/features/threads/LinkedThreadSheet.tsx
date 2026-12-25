import {
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { T, useGT } from "gt-react-native";
import { useRef, useSyncExternalStore } from "react";
import type * as React from "react";
import { AppState, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useLinkedSession, type LinkedSessionTarget } from "./use-linked-session";
import { useConnectSolusMachine } from "./use-connect-solus-machine";
import { solus } from "../../runtime";
import { rememberSession } from "./session-record";
import { pairedHostRoute } from "@solus/client-core/paired-hosts";
import type { LinkedThreadRouteParams } from "./linkedThreadRoute";
import { ReadOnlyFeedRows } from "./rows/read-only-feed";
import { useFeedSummary } from "@solus-mobile/features/conversation/feed/use-feed";
import type { FeedRowScope } from "./rows/feed-row-scope";
import { ReadOnlyComposerBar } from "./ReadOnlyComposerBar";
import { ThreadInspectorHeader, type ThreadInspectorPresentation } from "./thread-inspector-header";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

function EmptyTranscript() {
  return (
    <Text className="text-sm text-foreground-muted">
      <T>Nothing in this thread yet.</T>
    </Text>
  );
}

function ReadOnlyTranscript(props: { readonly scope: FeedRowScope }) {
  const summary = useFeedSummary(props.scope.feed);
  return summary.hasRows ? <ReadOnlyFeedRows scope={props.scope} /> : <EmptyTranscript />;
}

function FailureCard(props: {
  readonly failure: { title: string; detail: string; retryable: boolean };
  readonly stale: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  return (
    <View
      accessibilityLiveRegion="polite"
      className="gap-1 rounded-2xl border border-danger-border bg-danger px-3.5 py-3"
    >
      <Text className="font-t3-medium text-sm text-danger-foreground">{props.failure.title}</Text>
      <Text className="text-sm text-danger-foreground">
        {props.failure.detail}
        {props.stale ? ` ${gt("Showing what was read before.")}` : ""}
      </Text>
      {props.failure.retryable ? (
        <View className="mt-2 self-start">
          <Button size="compact" tone="secondary" label={gt("Try again")} onPress={props.onRetry} />
        </View>
      ) : null}
    </View>
  );
}

function LinkedThreadComposer(props: {
  readonly label: string;
  readonly via: string;
  readonly working: boolean;
  readonly action?: React.ReactNode;
  readonly notice?: React.ReactNode;
}) {
  const { label, via } = props;
  const gt = useGT();
  return (
    <>
      {props.notice}
      <ReadOnlyComposerBar>
        <View accessible className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} className="font-t3-bold text-sm text-foreground">
            <T>Read-only</T>
          </Text>
          <Text numberOfLines={1} className="font-sans text-xs text-foreground-secondary">
            {props.working
              ? gt("On {label} via {via} · Working", { label, via })
              : gt("On {label} via {via}", { label, via })}
          </Text>
        </View>
        {props.action}
      </ReadOnlyComposerBar>
    </>
  );
}

const subscribeAppState = (onChange: () => void) => {
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
};
const appIsActive = () => AppState.currentState === "active";

export function LinkedThreadView(props: {
  readonly target: LinkedSessionTarget;
  readonly parentSessionId?: string;
  readonly presentation?: ThreadInspectorPresentation;
}) {
  const { target } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const presentation = props.presentation ?? { onClose: () => navigation.goBack() };
  const inInspector = "onMaximize" in presentation;
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const appActive = useSyncExternalStore(subscribeAppState, appIsActive);
  const view = useLinkedSession(target, focused && appActive, props.parentSessionId);
  const label = target.label;
  const via = view.connected ? gt("direct connection") : view.relayed
    ? solus.connections.nameOf(target.viaEnvironmentId) ?? target.viaEnvironmentId
    : "Solus Cloud";
  const openThread = useOpenLinkedThread();
  const connection = useConnectSolusMachine();
  const open = () => {
    if (!inInspector) navigation.goBack();
    openThread({ environmentId: target.environmentId, threadId: target.threadId });
  };
  const connect = () => {
    if (view.canOpen) {
      open();
    } else {
      const pairing = solus.connections.pairingHolders()
        .flatMap(({ snapshot }) => snapshot?.hosts ?? [])
        .find(({ listing }) => listing.hostId === target.environmentId);
      const url = pairing ? pairedHostRoute(pairing)?.url : solus.registry.host(target.environmentId)?.routes[0]?.url;
      void connection.connect(target.environmentId, label, url ?? null, async () => {
        await rememberSession(target.environmentId, target.threadId);
        open();
      });
    }
  };
  return (
    <View collapsable={false} className={inInspector ? "flex-1 bg-screen" : "flex-1 bg-sheet"}>
      <ThreadInspectorHeader
        {...presentation}
        title={view.title || target.title || gt("Thread on {label}", { label })}
      />
      <ScreenContent>
        <ReadOnlyThreadHistory view={view} label={label} />
        <View
          className="gap-2 px-3 pt-1.5"
          style={{ paddingBottom: Math.max(insets.bottom, 10) + 6 }}
        >
          <LinkedThreadComposer
            label={label}
            via={via}
            working={view.working}
            action={
              view.canOpen || !view.connected ? (
                <Button
                  tone="secondary"
                  label={view.canOpen ? gt("Open session") : gt("Connect to interact")}
                  loading={connection.connecting}
                  disabled={connection.connecting}
                  onPress={connect}
                />
              ) : undefined
            }
          />
        </View>
      </ScreenContent>
    </View>
  );
}

export function ReadOnlyThreadHistory({
  view,
  label,
}: {
  readonly view: Pick<
    ReturnType<typeof useLinkedSession>,
    "error" | "scope" | "ready" | "hasOlder" | "paging" | "historyFailed" | "retry" | "loadEarlier"
  >;
  readonly label: string;
}) {
  const gt = useGT();
  const failure = view.error
    ? { title: gt("Couldn’t read session"), detail: view.error, retryable: true }
    : null;
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const atEnd = useRef(true);
  const showHistoryError = view.ready && view.hasOlder && view.historyFailed;
  const lastLayoutHadHistoryError = useRef(false);
  const height = useRef(0);
  const loading = useRef(false);
  const fill = (distance: number) => {
    if (!view.ready || !view.hasOlder || view.paging || view.historyFailed || loading.current ||
        !height.current || distance > height.current * 2) return;
    loading.current = true;
    void view.loadEarlier().finally(() => { loading.current = false; });
  };
  return (
    <ScrollView
      ref={scroll}
      nestedScrollEnabled
      className="flex-1"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="gap-3 px-5 pb-3 pt-3"
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      onLayout={event => { height.current = event.nativeEvent.layout.height; }}
      scrollEventThrottle={64}
      onScroll={({ nativeEvent }) => {
        const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
        atEnd.current = contentSize.height - layoutMeasurement.height - contentOffset.y < 80;
        fill(atEnd.current ? contentSize.height - layoutMeasurement.height : contentOffset.y);
      }}
      onContentSizeChange={(_width, contentHeight) => {
        if (atEnd.current) fill(contentHeight - height.current);
        const historyErrorChanged = lastLayoutHadHistoryError.current !== showHistoryError;
        lastLayoutHadHistoryError.current = showHistoryError;
        if (atEnd.current && !historyErrorChanged) scroll.current?.scrollToEnd({ animated: false });
      }}
    >
      {!view.ready ? (
        failure === null ? (
          <View className="flex-row items-center gap-2 pt-6">
            <AppActivityIndicator size="small" />
            <Text className="text-sm text-foreground-muted">
              {gt("Reading from {label}…", { label })}
            </Text>
          </View>
        ) : (
          <FailureCard failure={failure} stale={false} onRetry={view.retry} />
        )
      ) : (
        <>
          {view.paging ? <AppActivityIndicator size="small" /> : null}
          {showHistoryError ? (
            <View className="flex-row flex-wrap justify-center">
              <Button
                size="compact"
                tone="text"
                label={gt("Try again")}
                loading={view.paging}
                disabled={view.paging}
                onPress={view.loadEarlier}
              />
              <Text
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
                className="w-full text-center text-xs text-danger-foreground"
              >
                {gt("Could not load earlier turns. Try again.")}
              </Text>
            </View>
          ) : null}
          {view.scope ? <ReadOnlyTranscript scope={view.scope} /> : <EmptyTranscript />}
          {failure === null ? null : <FailureCard failure={failure} stale onRetry={view.retry} />}
        </>
      )}
    </ScrollView>
  );
}

export function LinkedThreadSheet({ route }: StaticScreenProps<LinkedThreadRouteParams>) {
  const { viaEnvironmentId, environmentId, threadId, label, title, parentSessionId } = route.params;
  return (
    <LinkedThreadView
      key={`${viaEnvironmentId}:${environmentId}:${threadId}`}
      parentSessionId={parentSessionId}
      target={{
        viaEnvironmentId,
        environmentId,
        threadId,
        label,
        title: title ?? null,
      }}
    />
  );
}
