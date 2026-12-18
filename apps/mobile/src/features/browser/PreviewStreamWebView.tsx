import {
  browserControlAction,
  browserGuestViewport,
  type BrowserPage,
  type BrowserSelectMenu,
} from "@solus/contracts/browser-types";
import { LegendList } from "@legendapp/list/react-native";
import * as Clipboard from "expo-clipboard";
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { useGT } from "gt-react-native";
import { ActivityIndicator, Alert, Platform, View } from "react-native";
import { WebView } from "react-native-webview";

import { solus as app } from "../../runtime";
import { AppText } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { Sheet } from "../../components/ui/Sheet";
import { BrowserPageRequests } from "./BrowserPageRequests";
import { browserPageStatusLabel } from "./browserPages";
import { FrameBridge } from "./frame-bridge";
import type { BrowserFrameWatch } from "@solus-mobile/features/browser/native-browser";
import { useListened } from "@solus-mobile/app/app-context";
import {
  editableProbeExpression,
  previewStreamDocument,
  previewStreamMessage,
  type PreviewStreamConfiguration,
  type PreviewStreamInput,
} from "./preview-stream-document";
import { previewStreamSource } from "./preview-stream-source.generated";

export interface PreviewStreamRef {
  readonly paste: () => void;
  readonly togglePictureInPicture: () => void;
}

export interface PreviewPictureInPictureState {
  readonly supported: boolean;
  readonly active: boolean;
}

type PreviewStreamProps = {
  readonly ref?: Ref<PreviewStreamRef>;
  readonly hostId: string;
  readonly page: BrowserPage;
  readonly interactive: boolean;
  readonly background: string;
  readonly compact?: boolean;
  readonly onPictureInPicture?: (state: PreviewPictureInPictureState, detail?: string) => void;
  readonly onStreamingChange?: (streaming: boolean) => void;
  readonly onScrollDirection?: (direction: "up" | "down") => void;
  readonly onSize?: (size: { readonly width: number; readonly height: number }) => void;
};

function pageTakesInput(page: BrowserPage): boolean {
  return !page.basicAuthChallenge && !page.devToolsOpen && page.hostKind !== "none";
}

function BrowserPageStatus({ hostId, page, interactive, connected, inputError }: {
  hostId: string;
  page: BrowserPage;
  interactive: boolean;
  connected: boolean;
  inputError: string | null;
}) {
  const gt = useGT();
  const accessNotice = useListened(app.connections.changes, () => app.browser.accessNotice(hostId, page));
  const canUse = useListened(app.connections.changes, () => app.connections.may(hostId, "host.use"));
  const controlAction = interactive && canUse && !accessNotice ? browserControlAction(page) : null;
  return (
    <View className="flex-row items-center gap-2 border-b border-secondary-border px-3 py-2">
      <AppText numberOfLines={2} className="flex-1 text-xs text-foreground-muted">
        {accessNotice ?? (page.control?.controller === "you"
          ? inputError ?? gt("You have control")
          : page.control?.controller === "agent" ? gt("Agent has control")
          : page.control?.controller === "changing" ? gt("Updating…")
          : page.control?.controller === "another-viewer" ? gt("Another viewer has control")
          : inputError ?? browserPageStatusLabel(page))}
      </AppText>
      {controlAction ? (
        <ControlPill
          variant="pill"
          disabled={!connected}
          label={controlAction === "release" ? gt("Release control") : gt("Take control")}
          onPress={() => void app.browser.changeControl(hostId, page).catch((cause: Error) =>
            Alert.alert(gt("Could not change this browser tab"), cause.message),
          )}
        />
      ) : null}
    </View>
  );
}

type StreamStatus = "connecting" | "streaming" | "error";

function showPageRequests(status: StreamStatus, waitingForSignIn: boolean, connected: boolean) {
  return waitingForSignIn ? connected && status !== "error" : status === "streaming";
}

export function PreviewStreamWebView({ ref, ...props }: PreviewStreamProps) {
  const [attempt, setAttempt] = useState(0);
  const processRetried = useRef(false);
  const configuration = JSON.stringify({
    interactive: props.interactive,
    background: props.background,
  } satisfies PreviewStreamConfiguration);
  return (
    <PreviewStreamDocumentView
      key={`${attempt}:${props.hostId}:${props.page.browserPageId}:${configuration}`}
      {...props}
      ref={ref}
      configuration={configuration}
      onRetry={() => {
        processRetried.current = false;
        setAttempt((current) => current + 1);
      }}
      onStreaming={() => {
        processRetried.current = false;
      }}
      onRecoverProcess={() => {
        if (processRetried.current) return false;
        processRetried.current = true;
        setAttempt((current) => current + 1);
        return true;
      }}
    />
  );
}

function PreviewStreamDocumentView({
  ref,
  hostId,
  page,
  interactive,
  background,
  compact,
  configuration,
  onPictureInPicture,
  onStreamingChange,
  onSize,
  onScrollDirection,
  onRetry,
  onStreaming,
  onRecoverProcess,
}: PreviewStreamProps & {
  readonly configuration: string;
  readonly onRetry: () => void;
  readonly onStreaming: () => void;
  readonly onRecoverProcess: () => boolean;
}) {
  const webView = useRef<WebView<object>>(null);
  const active = useRef(false);
  const failed = useRef(false);
  const bootstrapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watch = useRef<BrowserFrameWatch | null>(null);
  const [status, setStatus] = useState<StreamStatus>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [selectOffer, setSelectOffer] = useState<BrowserSelectMenu | null>(null);
  const clickSequence = useRef(0);
  const { browserPageId } = page;
  const watchNotice = useListened(app.connections.changes, () =>
    app.browser.watchNotice(hostId, page),
  );
  const canInteract = interactive && watchNotice === null;
  const takesInput = canInteract && pageTakesInput(page);
  const connected = useListened(
    app.connections.changes,
    () => app.connections.readiness(hostId).readiness === "ready",
  );
  const canOfferMenu = takesInput && connected && !compact;
  const selectMenu =
    canOfferMenu && status === "streaming" && selectOffer?.id === page.selectMenuId
      ? selectOffer
      : null;
  const inject = (script: string) => webView.current?.injectJavaScript(`${script}; true;`);
  const bridge = useRef<FrameBridge | null>(null);
  const clearBootstrapTimer = () => {
    if (bootstrapTimer.current === null) return;
    clearTimeout(bootstrapTimer.current);
    bootstrapTimer.current = null;
  };
  const fail = (message: string) => {
    if (!active.current || failed.current) return;
    failed.current = true;
    clearBootstrapTimer();
    watch.current?.stop();
    watch.current = null;
    bridge.current?.reset();
    inject("window.SolusPreviewStream?.stop()");
    onStreamingChange?.(false);
    setError(message);
    setStatus("error");
  };
  const bootstrapTimedOut = useEffectEvent(() =>
    fail("Browser viewer could not start. Reconnect to try again."),
  );
  const streamEnded = useEffectEvent(() => onStreamingChange?.(false));
  useLayoutEffect(() => {
    active.current = true;
    const view = webView.current;
    bridge.current = new FrameBridge((seq, base64) =>
      view?.injectJavaScript(`window.SolusPreviewStream?.frame(${seq},"${base64}"); true;`),
    );
    return () => {
      active.current = false;
      watch.current?.stop();
      watch.current = null;
      bridge.current?.reset();
      view?.injectJavaScript("window.SolusPreviewStream?.stop(); true;");
      streamEnded();
    };
  }, []);
  const waitingForSignIn = page.basicAuthChallenge != null;
  useEffect(() => {
    if (status !== "connecting" || waitingForSignIn) return;
    bootstrapTimer.current = setTimeout(bootstrapTimedOut, 15_000);
    return clearBootstrapTimer;
  }, [status, waitingForSignIn]);
  const { width: viewportWidth, height: viewportHeight } = browserGuestViewport(page);
  useEffect(() => {
    inject(`window.SolusPreviewStream?.viewport(${viewportWidth},${viewportHeight})`);
  }, [viewportWidth, viewportHeight]);
  useEffect(() => {
    inject(`window.SolusPreviewStream?.enabled(${JSON.stringify(takesInput)})`);
  }, [takesInput]);
  useLayoutEffect(() => {
    if (!canOfferMenu) {
      clickSequence.current++;
      setSelectOffer(null);
    }
  }, [canOfferMenu]);
  const [source] = useState(() => ({
    html: previewStreamDocument(configuration, previewStreamSource),
    baseUrl: Platform.OS === "android" ? "https://localhost/" : "file:///",
  }));
  const send = (op: Parameters<typeof app.browser.interact>[2]) => {
    const sequence = op.kind === "clickAt" ? ++clickSequence.current : null;
    return app.browser.interact(hostId, browserPageId, op).then(
      (result) => {
        if (!active.current || failed.current) return;
        setInputError(result.ok ? null : (result.message ?? "The page did not take the input."));
        if (sequence !== null && sequence === clickSequence.current) {
          setSelectOffer(result.selectMenu ?? null);
        }
      },
      (cause: unknown) => setInputError(cause instanceof Error ? cause.message : String(cause)),
    );
  };
  const answerSelectMenu = (id: string, index: number | null) => {
    if (selectMenu?.id !== id) return;
    setSelectOffer((current) => (current?.id === id ? null : current));
    void send({ kind: "answerSelectMenu", id, index });
  };
  const forwardInput = (input: PreviewStreamInput) => {
    if (!takesInput) return;
    if (input.kind === "scrollAt" && input.deltaY)
      onScrollDirection?.(input.deltaY > 0 ? "down" : "up");
    void send(canOfferMenu && input.kind === "clickAt" ? { ...input, selectMenu: true } : input);
  };
  const paste = () =>
    void Clipboard.getStringAsync().then(
      (text) => {
        if (text && takesInput) void send({ kind: "insertText", text });
      },
      () => Alert.alert("Could not read the clipboard"),
    );
  useImperativeHandle(ref, () => ({
    paste,
    togglePictureInPicture: () => inject("window.SolusPreviewStream?.pictureInPicture()"),
  }));
  const startFrames = () => {
    if (watch.current) return watch.current;
    watch.current = app.browser.watchFrames(
      hostId,
      browserPageId,
      (header, data) => bridge.current?.push(header.seq, data),
      (cause) => fail(cause.message || "This host cannot stream the page."),
    );
    return watch.current;
  };
  const processTerminated = () => {
    if (!active.current || failed.current) return;
    watch.current?.stop();
    watch.current = null;
    bridge.current?.reset();
    onStreamingChange?.(false);
    if (!onRecoverProcess()) fail("Browser viewer stopped. Reconnect to try again.");
  };
  return (
    <View className="flex-1" style={{ backgroundColor: background }}>
      {!compact ? (
        <BrowserPageStatus
          hostId={hostId}
          page={page}
          interactive={interactive}
          connected={connected}
          inputError={inputError}
        />
      ) : null}
      <View className="relative flex-1">
        <WebView<object>
          ref={webView}
          source={source}
          originWhitelist={["*"]}
          scrollEnabled={false}
          bounces={false}
          mixedContentMode="always"
          allowUniversalAccessFromFileURLs
          contentInsetAdjustmentBehavior="never"
          setSupportMultipleWindows={false}
          allowsInlineMediaPlayback
          allowsPictureInPictureMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          style={{ flex: 1, backgroundColor: background }}
          onLoad={() => {
            inject(`window.SolusPreviewStream?.viewport(${viewportWidth},${viewportHeight})`);
            inject(`window.SolusPreviewStream?.enabled(${JSON.stringify(takesInput)})`);
          }}
          onError={() => fail("Browser viewer could not load. Reconnect to try again.")}
          onHttpError={() => fail("Browser viewer could not load. Reconnect to try again.")}
          onContentProcessDidTerminate={processTerminated}
          onRenderProcessGone={processTerminated}
          onShouldStartLoadWithRequest={(request) =>
            request.url === "about:blank" || request.url === source.baseUrl
          }
          onMessage={(event) => {
            if (!active.current || failed.current) return;
            const message = previewStreamMessage(event.nativeEvent.data);
            if (message === null) return;
            switch (message.type) {
              case "painted":
                bridge.current?.painted(message.seq);
                return;
              case "size":
                startFrames().setCaps({
                  maxWidth: Math.ceil(message.width * message.pixelRatio),
                  maxHeight: Math.ceil(message.height * message.pixelRatio),
                });
                onSize?.({ width: message.width, height: message.height });
                return;
              case "input":
                forwardInput(message.input);
                return;
              case "probe": {
                if (!takesInput) return;
                const { x, y } = message;
                void app.browser
                  .interact(hostId, browserPageId, {
                    kind: "evaluate",
                    expression: editableProbeExpression(x, y),
                  })
                  .then(
                    (result) =>
                      inject(
                        `window.SolusPreviewStream?.probeResult(${x},${y},${result.ok && result.value === "true"})`,
                      ),
                    () => {},
                  );
                return;
              }
              case "pictureInPicture":
                onPictureInPicture?.(message, message.detail);
                return;
              case "status":
                if (message.status !== "connecting") clearBootstrapTimer();
                if (message.status === "error") {
                  fail(message.detail ?? "Browser stream failed.");
                  return;
                }
                setStatus(message.status);
                onStreamingChange?.(message.status === "streaming");
                if (message.status === "streaming") onStreaming();
            }
          }}
        />
      </View>
      {!compact && canInteract && showPageRequests(status, waitingForSignIn, connected) ? (
        <BrowserPageRequests hostId={hostId} page={page} />
      ) : null}
      {selectMenu ? (
        <Sheet
          key={selectMenu.id}
          title="Choose an option"
          onClose={() => answerSelectMenu(selectMenu.id, null)}
        >
          <LegendList
            data={selectMenu.options}
            keyExtractor={(_, index) => String(index)}
            extraData={selectMenu}
            estimatedItemSize={48}
            className="flex-1"
            nestedScrollEnabled
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
            renderItem={({ item, index }) => (
              <ListChoiceRow
                label={item.label}
                selected={index === selectMenu.selectedIndex}
                separated={index > 0}
                disabled={item.disabled}
                onPress={() => answerSelectMenu(selectMenu.id, index)}
              />
            )}
          />
        </Sheet>
      ) : null}
      {status !== "streaming" ? (
        <View
          className="absolute inset-0 items-center justify-center gap-4 px-6"
          style={{ backgroundColor: background }}
        >
          {status === "connecting" ? <ActivityIndicator colorClassName="accent-icon" /> : null}
          {compact ? null : (
            <AppText
              accessibilityLiveRegion="polite"
              className="text-center text-sm text-foreground-muted"
            >
              {status === "error" ? error : "Connecting to browser..."}
            </AppText>
          )}
          {status === "error" && !compact ? (
            <ControlPill variant="pill" label="Reconnect" onPress={onRetry} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
