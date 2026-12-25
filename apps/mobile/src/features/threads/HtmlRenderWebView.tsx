import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useNavigation } from "@react-navigation/native";
import {
  HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT,
  clampHtmlRenderHeight,
  injectHtmlRenderBootstrap,
  htmlRenderFileName,
  htmlRenderFrameHeight,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  readHtmlRenderImageRequest,
  type HtmlRenderReference,
  type HtmlRenderTheme,
} from "@solus-mobile/lib/shared/htmlRender";
import { injectMcpAppCsp } from "@solus-mobile/lib/shared/mcpApp";
import { T, useGT } from "gt-react-native";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Modal, Platform, Pressable, View, type ColorValue } from "react-native";
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { SymbolView } from "../../components/ui/AppSymbol";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { AppText as Text } from "../../components/ui/AppText";
import { mobileHtmlRenderTheme } from "../../lib/htmlRenderTheme";
import { HtmlPreviewView } from "../../native/HtmlPreviewView";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useAssetUrlState, useRefreshAssetUrl } from "@solus-mobile/app/use-asset-url";
import { solus } from "../../runtime";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { webViewDecelerationRate } from "../../lib/webViewDecelerationRate";
import { readArtifactPageAttachmentId } from "@solus/contracts/artifact-page";
import { type FrameHeightTarget, useFrameHeightReport } from "./frame-height-report";

const ROW_BOTTOM_MARGIN = 8;
const ACTION_ROW_HEIGHT = 32;
const FULL_SCREEN_GUTTER = 16;

export function htmlRenderRowHeight(frameHeight: number) {
  return ACTION_ROW_HEIGHT + frameHeight + ROW_BOTTOM_MARGIN;
}

function useHtmlRenderTheme() {
  const { themeId, themeAppearance, themeVariables, systemColorsActive } =
    useAppearancePreferences();
  return useMemo(
    () =>
      mobileHtmlRenderTheme({
        themeId,
        appearance: themeAppearance,
        variables: themeVariables,
        systemColors: systemColorsActive,
        platform: Platform.OS,
      }),
    [themeId, themeAppearance, themeVariables, systemColorsActive],
  );
}

function postTheme(view: WebView<object> | null, theme: HtmlRenderTheme) {
  view?.injectJavaScript(
    `window.postMessage(${JSON.stringify(htmlRenderThemeMessage(theme))}, "*"); true;`,
  );
}

const OVERFLOW_MESSAGE_TYPE = "t3-html-render-overflow";

const OVERFLOW_SCRIPT = `(function(){var last;function report(){var d=document.documentElement,b=document.body;var x=Math.max(d.scrollWidth,b?b.scrollWidth:0)>window.innerWidth+1,y=Math.max(d.scrollHeight,b?b.scrollHeight:0)>window.innerHeight+1,h=Math.ceil(d.getBoundingClientRect().height),o=x+","+y+","+h;if(o===last)return;last=o;window.ReactNativeWebView.postMessage(JSON.stringify({type:${JSON.stringify(OVERFLOW_MESSAGE_TYPE)},x:x,y:y,height:h}));}report();if(window.ResizeObserver){var r=new ResizeObserver(report);r.observe(document.documentElement);if(document.body)r.observe(document.body);}window.addEventListener("resize",report);})();true;`;

type Overflow = { readonly x: boolean; readonly y: boolean; readonly height: number };

const NO_OVERFLOW: Overflow = { x: false, y: false, height: 0 };

function parseMessage(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

function readOverflowMessage(message: unknown): Overflow | null {
  return typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === OVERFLOW_MESSAGE_TYPE &&
    "x" in message &&
    typeof message.x === "boolean" &&
    "y" in message &&
    typeof message.y === "boolean" &&
    "height" in message &&
    typeof message.height === "number" &&
    Number.isFinite(message.height)
    ? { x: message.x, y: message.y, height: message.height }
    : null;
}

function imagePreviewSource(
  message: unknown,
  documentUrl: string | undefined,
  isolated: boolean,
): FilePreviewSource | null {
  const request = readHtmlRenderImageRequest(message);
  if (!request) return null;
  const allowed = (url: string) => {
    if (/^data:image\//i.test(url)) return true;
    if (isolated) return false;
    try {
      const image = new URL(url);
      return image.protocol === "https:" ||
        (documentUrl !== undefined && image.origin === new URL(documentUrl).origin);
    } catch {
      return false;
    }
  };
  const selected = request.images[request.index];
  if (!selected || !allowed(selected.src)) return null;
  return {
    kind: "image",
    uri: selected.src,
    name: selected.name,
    gallery: request.images.filter(({ src }) => allowed(src)).map(({ src, name }) => ({
      kind: "image",
      uri: src,
      name,
    })),
  };
}

const withoutFragment = (url: string) => url.split("#", 1)[0];

export const ThreadHtmlPreviewsReady = createContext(true);

export function HtmlRenderWebView(
  props: (
    | { readonly uri: string; readonly html?: never; readonly isolated?: never }
    | { readonly html: string; readonly uri?: never; readonly isolated?: boolean }
  ) & {
    readonly onHeight?: (height: number) => void;
    readonly onContentSize?: (width: number, height: number) => void;
    readonly title: string;
    readonly nested: boolean;
    readonly onLoadError?: () => void;
  },
) {
  const previewsReady = useContext(ThreadHtmlPreviewsReady);
  const theme = useHtmlRenderTheme();
  const openLink = useOpenPullRequest();
  const [initialTheme] = useState(theme);
  const [generation, setGeneration] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const contentOpacity = useSharedValue(0);
  const [overflow, setOverflow] = useState(NO_OVERFLOW);
  const [preview, setPreview] = useState<{ url: string | undefined; source: FilePreviewSource } | null>(null);
  const webView = useRef<WebView<object>>(null);
  const frameWidth = useRef(0);
  const crashes = useRef(0);
  const shownTheme = useRef<HtmlRenderTheme | null>(null);
  const source = useMemo(
    () =>
      props.html === undefined
        ? { uri: props.uri + htmlRenderThemeFragment(initialTheme) }
        : {
            html: injectMcpAppCsp(
              injectHtmlRenderBootstrap(props.html),
              props.isolated
                ? undefined
                : { resourceDomains: ["https:"], connectDomains: ["https:"] },
            ),
          },
    [props.html, props.uri, props.isolated, initialTheme],
  );
  useEffect(() => {
    if (shownTheme.current === null || shownTheme.current === theme) return;
    shownTheme.current = theme;
    postTheme(webView.current, theme);
  }, [theme]);
  const restart = () => {
    crashes.current += 1;
    if (crashes.current > 1) {
      props.onLoadError?.();
      return;
    }
    shownTheme.current = null;
    setLoaded(false);
    contentOpacity.value = 0;
    setOverflow(NO_OVERFLOW);
    setGeneration((value) => value + 1);
  };
  const webViewFadeStyle = useAnimatedStyle(() => ({
    flex: 1,
    opacity: contentOpacity.value,
  }));
  const scrollable = !props.nested || overflow.x || overflow.y;
  if (props.nested && !previewsReady) return null;
  return (
    <HtmlPreviewView
      onLayout={(event) => {
        frameWidth.current = event.nativeEvent.layout.width;
      }}
      style={
        props.nested
          ? { flex: 1 }
          : {
              flex: 1,
              paddingHorizontal: FULL_SCREEN_GUTTER,
              backgroundColor: theme.variables["--background"],
            }
      }
    >
      <Animated.View style={webViewFadeStyle}>
        <WebView<object>
          key={generation}
          ref={webView}
          source={source}
          {...(props.html !== undefined && {
            originWhitelist: ["*"],
            allowFileAccess: false,
            allowFileAccessFromFileURLs: false,
            allowUniversalAccessFromFileURLs: false,
            incognito: Platform.OS === "ios",
          })}
          accessibilityLabel={props.title}
          style={{ flex: 1, backgroundColor: "transparent" }}
          allowsInlineMediaPlayback
          contentInsetAdjustmentBehavior={props.nested ? "never" : "automatic"}
          bounces={!props.nested}
          showsVerticalScrollIndicator={!props.nested}
          showsHorizontalScrollIndicator={!props.nested}
          scrollEnabled={scrollable}
          decelerationRate={webViewDecelerationRate}
          nestedScrollEnabled={props.nested && overflow.y}
          overScrollMode={props.nested ? "never" : "always"}
          onShouldStartLoadWithRequest={(request) =>
            request.isTopFrame === false ||
            withoutFragment(request.url) === withoutFragment(props.uri ?? "about:blank")
          }
          onOpenWindow={(event) => {
            const url = event.nativeEvent.targetUrl;
            if (/^https?:/i.test(url)) void openLink(url);
          }}
          onLoadEnd={() => {
            setLoaded(true);
            contentOpacity.value = withTiming(1, {
              duration: 280,
              easing: Easing.bezier(0.33, 0, 0.2, 1),
              reduceMotion: ReduceMotion.System,
            });
            shownTheme.current = theme;
            if (props.html !== undefined || theme !== initialTheme) postTheme(webView.current, theme);
          }}
          onError={props.onLoadError}
          onHttpError={props.onLoadError}
          onContentProcessDidTerminate={restart}
          onRenderProcessGone={restart}
          injectedJavaScript={
            props.nested
              ? OVERFLOW_SCRIPT + HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT
              : HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT
          }
          onMessage={(event: WebViewMessageEvent) => {
            const message = parseMessage(event.nativeEvent.data);
            const image = imagePreviewSource(message, props.uri, props.isolated === true);
            if (image) {
              setPreview({ url: props.uri, source: image });
              return;
            }
            const next = props.nested ? readOverflowMessage(message) : null;
            if (next) {
              setOverflow(next);
              if (next.height > 0) props.onHeight?.(clampHtmlRenderHeight(next.height));
              if (next.height > 0 && frameWidth.current > 0)
                props.onContentSize?.(frameWidth.current, next.height);
            }
          }}
        />
      </Animated.View>
      <FilePreviewModal
        source={preview?.url === props.uri ? preview?.source ?? null : null}
        onRequestClose={() => setPreview(null)}
      />
      {loaded ? null : (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <AppActivityIndicator />
        </View>
      )}
    </HtmlPreviewView>
  );
}

export function ThreadHtmlRender(props: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly render: HtmlRenderReference;
  readonly frameWidth: number;
  readonly iconColor: ColorValue;
  readonly action?: ReactNode;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { attachmentId, title } = props.render;
  const height = htmlRenderFrameHeight(props.render, props.frameWidth);
  const reportHeight = useFrameHeightReport(
    readArtifactPageAttachmentId(attachmentId),
    props.render.heights,
  );
  const fileName = htmlRenderFileName(title);
  const resource = {
    _tag: "attachment" as const,
    attachmentId,
    fileName,
    mimeType: "text/html",
    disposition: "inline" as const,
  };
  const asset = useAssetUrlState(solus.assetUrls, props.environmentId, resource);
  const refresh = useRefreshAssetUrl(solus.assetUrls, props.environmentId, resource);
  const [uri, setUri] = useState<string | null>(null);
  if (uri === null && asset._tag === "Success") setUri(asset.url);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retried = useRef(false);
  const handleLoadError = () => {
    if (retried.current) {
      setFailed(true);
      return;
    }
    retried.current = true;
    void refresh().then((next) => {
      if (next === null) setFailed(true);
      else if (next !== uri) setUri(next);
      else setAttempt((value) => value + 1);
    });
  };

  return (
    <View style={{ marginBottom: ROW_BOTTOM_MARGIN }}>
      <View style={{ height: ACTION_ROW_HEIGHT }} className="flex-row items-start justify-end gap-3">
        {props.action}
        {uri !== null && !failed ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Open {title}", { title })}
            hitSlop={8}
            className="h-7 w-7 items-center justify-center rounded-full border border-border/60 bg-card/80"
            onPress={() =>
              navigation.navigate("ThreadAttachment", {
                environmentId: String(props.environmentId),
                threadId: String(props.threadId),
                attachmentId,
                name: fileName,
                mimeType: "text/html",
                sizeBytes: "0",
                htmlRender: "1",
              })
            }
          >
            <SymbolView
              name="arrow.up.left.and.arrow.down.right"
              size={12}
              tintColor={props.iconColor}
              type="monochrome"
            />
          </Pressable>
        ) : null}
      </View>
      <View style={{ height }}>
        {uri !== null && !failed ? (
          <HtmlRenderWebView
            key={`${uri}:${attempt}`}
            uri={uri}
            title={title}
            nested
            onContentSize={reportHeight}
            onLoadError={handleLoadError}
          />
        ) : failed || asset._tag === "Failure" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Reload {title}", { title })}
            className="flex-1 items-center justify-center"
            onPress={() => {
              retried.current = false;
              setFailed(false);
              if (uri === null) void refresh().then((next) => next !== null && setUri(next));
            }}
          >
            <Text className="text-sm text-foreground-muted">
              <T>Page unavailable</T>
            </Text>
          </Pressable>
        ) : (
          <View className="flex-1 items-center justify-center">
            <AppActivityIndicator />
          </View>
        )}
      </View>
    </View>
  );
}

const MAX_MEASURED_INLINE_HEIGHTS = 64;
const measuredInlineHeights = new Map<string, number>();

function rememberInlineHeight(key: string, value: number) {
  measuredInlineHeights.delete(key);
  measuredInlineHeights.set(key, value);
  if (measuredInlineHeights.size > MAX_MEASURED_INLINE_HEIGHTS) {
    measuredInlineHeights.delete(measuredInlineHeights.keys().next().value!);
  }
}

export function InlineHtmlRender({
  html,
  title,
  isolated,
  height: frameHeight,
  initialHeight,
  heightCacheKey,
  reportTarget,
  storedHeights,
}: {
  readonly html: string;
  readonly title: string;
  readonly isolated?: boolean;
  readonly height?: number;
  readonly initialHeight?: number;
  readonly heightCacheKey?: string;
  readonly reportTarget?: FrameHeightTarget;
  readonly storedHeights?: ReadonlyArray<readonly [width: number, height: number]>;
}) {
  const gt = useGT();
  const reportHeight = useFrameHeightReport(reportTarget ?? null, storedHeights);
  const [height, setHeight] = useState(
    () => (heightCacheKey ? measuredInlineHeights.get(heightCacheKey) : undefined) ?? initialHeight ?? 120,
  );
  const [failed, setFailed] = useState(false);
  const handleMeasuredHeight = (next: number) => {
    if (heightCacheKey) rememberInlineHeight(heightCacheKey, next);
    setHeight((current) => (Math.abs(current - next) <= 2 ? current : next));
  };
  const page = (nested: boolean) =>
    failed ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Reload {title}", { title })}
        className="flex-1 items-center justify-center"
        onPress={() => setFailed(false)}
      >
        <Text className="text-sm text-foreground-muted">
          <T>Page unavailable</T>
        </Text>
      </Pressable>
    ) : (
      <HtmlRenderWebView
        html={html}
        title={title}
        isolated={isolated}
        nested={nested}
        onHeight={nested && frameHeight === undefined ? handleMeasuredHeight : undefined}
        onContentSize={nested ? reportHeight : undefined}
        onLoadError={() => setFailed(true)}
      />
    );
  return (
    <InlinePreviewFrame title={title} expandedContent={() => page(false)}>
      <View style={{ height: frameHeight ?? height }}>{page(true)}</View>
    </InlinePreviewFrame>
  );
}

export function InlinePreviewFrame({ title, heading, children, expandedContent }: {
  readonly title: string;
  readonly children: ReactNode;
  readonly heading?: ReactNode;
  readonly expandedContent: () => ReactNode;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={{ marginBottom: ROW_BOTTOM_MARGIN }}>
      <View style={heading ? undefined : { height: ACTION_ROW_HEIGHT }} className="flex-row items-start justify-end gap-3">
        {heading && <View className="min-w-0 flex-1">{heading}</View>}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Open {title}", { title })}
          hitSlop={8}
          className="h-7 w-7 items-center justify-center rounded-full border border-border/60 bg-card/80"
          onPress={() => setExpanded(true)}
        >
          <SymbolView
            name="arrow.up.left.and.arrow.down.right"
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      </View>
      {children}
      {expanded && (
        <Modal
          visible
          animationType="slide"
          presentationStyle="fullScreen"
          onRequestClose={() => setExpanded(false)}
        >
          { }
          <View className="flex-1 bg-screen">
            <SafeAreaView style={{ flex: 1 }}>
              <View className="h-12 flex-row items-center gap-2 px-4">
                <Text numberOfLines={1} className="flex-1 font-t3-medium text-base text-foreground">
                  {title}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Close {title}", { title })}
                  className="h-11 w-11 items-center justify-center"
                  onPress={() => setExpanded(false)}
                >
                  <SymbolView
                    name="xmark"
                    size={16}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                </Pressable>
              </View>
              {expandedContent()}
            </SafeAreaView>
          </View>
        </Modal>
      )}
    </View>
  );
}
