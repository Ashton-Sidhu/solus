import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  overflow: null as ((event: { nativeEvent: { data: string } }) => void) | null,
  openedLinks: [] as string[],
  openWindow: null as ((event: { nativeEvent: { targetUrl: string } }) => void) | null,
}));

type Children = { children?: ReactNode };

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children, style }: Children & { style?: { height?: number } }) => <div data-height={style?.height}>{children}</div>,
  Pressable: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: ({ children }: Children) => <div>{children}</div> }));
vi.mock("react-native-webview", () => ({
  WebView: (props: { onOpenWindow: typeof harness.openWindow; onMessage: typeof harness.overflow }) => {
    harness.openWindow = props.onOpenWindow;
    harness.overflow = props.onMessage;
    return <div data-webview />;
  },
}));
vi.mock("../../components/ui/FilePreviewModal", () => ({
  FilePreviewModal: ({ source }: { source?: { uri: string; gallery: { uri: string }[] } }) =>
    source ? <div data-preview={source.uri} data-gallery={source.gallery.map(({ uri }) => uri).join(",")} /> : null,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../lib/htmlRenderTheme", () => ({
  mobileHtmlRenderTheme: () => ({ variables: {} }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({}),
}));
vi.mock("../../state/assets", () => ({
  useAssetUrlState: () => ({ _tag: "Initial" }),
  useRefreshAssetUrl: () => async () => null,
}));
vi.mock("../../native/useOpenPullRequest", () => ({
  useOpenPullRequest: () => async (url: string) => {
    harness.openedLinks.push(url);
    return true;
  },
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));

import { HtmlRenderWebView, InlineHtmlRender, ThreadHtmlPreviewsReady } from "./HtmlRenderWebView";

it("opens a render's issue link the way the thread's own links open", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(<HtmlRenderWebView uri="https://assets.test/render.html" title="Links" nested />),
  );

  const issueUrl = "https://github.com/pingdotgg/t3code/issues/41939";
  await act(async () => harness.openWindow?.({ nativeEvent: { targetUrl: issueUrl } }));

  expect(harness.openedLinks).toEqual([issueUrl]);
  await act(async () => root.unmount());
});

it("keeps the reserved transcript height when the embedded page reports overflow", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = (ready: boolean) => root.render(
    <ThreadHtmlPreviewsReady value={ready}>
      <InlineHtmlRender html="<p>diagram</p>" title="Diagram" height={323} />
    </ThreadHtmlPreviewsReady>,
  );
  await act(async () => render(false));
  expect(container.querySelector('[data-height="323"]')).not.toBeNull();
  expect(container.querySelector("[data-webview]")).toBeNull();
  await act(async () => render(true));
  expect(container.querySelector("[data-webview]")).not.toBeNull();
  expect(container.querySelector('[data-height="323"]')).not.toBeNull();
  expect(harness.overflow).toBeTypeOf("function");
  await act(async () => harness.overflow?.({ nativeEvent: {
    data: JSON.stringify({ type: "t3-html-render-overflow", x: false, y: true, height: 640 }),
  } }));
  expect(container.querySelector('[data-height="323"]')).not.toBeNull();
  expect(container.querySelector('[data-height="640"]')).toBeNull();
  await act(async () => root.unmount());
});

it("opens the image gallery without passing cross-origin HTTP URLs to the native reader", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const documentUrl = "http://signed-host.test/render.html?token=render";
  const imageUrl = "http://signed-host.test/image.png?token=image";
  await act(async () =>
    root.render(<HtmlRenderWebView uri={documentUrl} title="Images" nested />),
  );
  await act(async () => harness.overflow?.({
    nativeEvent: {
      data: JSON.stringify({
        jsonrpc: "2.0",
        method: "t3/notifications/open-image",
        params: {
          src: imageUrl,
          images: [{ src: imageUrl }, { src: "http://different-host.test/image.png" }],
          index: 0,
        },
      }),
    },
  }));
  expect(container.querySelector("[data-preview]")?.getAttribute("data-gallery")).toBe(imageUrl);
  await act(async () =>
    root.render(<HtmlRenderWebView uri="https://other-scope.test/render.html" title="Images" nested />),
  );
  expect(container.querySelector("[data-preview]")).toBeNull();
  await act(async () => root.unmount());
});
