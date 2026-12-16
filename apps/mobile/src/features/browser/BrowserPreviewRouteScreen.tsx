import { SheetHeader } from "../../components/ui/SheetHeader";
import * as Dialog from "../../components/ui/Dialog";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { addressProblem, navigableAddress } from "@solus/client-core/browser-address";
import { browserWebUrl } from "@solus/contracts/browser-library";
import { BrowserStart } from "./BrowserStart";
import { useListened } from "@solus-mobile/app/app-context";
import { solus } from "../../runtime";
import { msg, useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { ControlPill } from "../../components/ui/ControlPill";
import { Menu } from "../../components/ui/Menu";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { m } from "../../i18n/messages";
import { useAppForeground } from "../../lib/appState";

import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useCopyReferenceTarget } from "../keyboard/copyReferenceTarget";
import { loginOrigin } from "@solus/contracts/browser-passwords";
import { BrowserLibrary, BrowserSuggestions } from "./BrowserLibrary";
import { BrowserChrome } from "./BrowserBar";
import { BrowserTabMenu, libraryAction } from "./BrowserTabMenu";
import {
  browserPageTitle,
  browserPageUrl,
  followOpenedPage,
  latestBrowserPage,
} from "./browserPages";
import {
  PreviewStreamWebView,
  type PreviewPictureInPictureState,
  type PreviewStreamRef,
} from "./PreviewStreamWebView";

const NO_PICTURE_IN_PICTURE: PreviewPictureInPictureState = { supported: false, active: false };

type BrowserPreviewRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
  readonly tabId?: string;
}>;

export function BrowserPreviewRouteScreen({ route }: BrowserPreviewRouteScreenProps) {
  const navigation = useNavigation();
  const onClose = () => navigation.goBack();
  const { environmentId, threadId } = route.params;
  if (!environmentId?.trim() || !threadId?.trim()) {
    return <BrowserUnavailableScreen onClose={onClose} />;
  }
  return (
    <BrowserPreviewScreen
      environmentId={environmentId}
      threadId={threadId}
      initialTabId={route.params.tabId ?? null}
      onClose={onClose}
    />
  );
}

function BrowserUnavailableScreen({ onClose }: { readonly onClose: () => void }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  return (
    <View
      className="flex-1 bg-sheet"
      style={{ paddingTop: contentTopInset, paddingBottom: insets.bottom }}
    >
      <SheetHeader
        title={gt("Browser", { $context: "screen title" })}
        onClose={onClose}
        accessibilityLabel={gt("Close browser")}
      />
    </View>
  );
}

function BrowserPreviewScreen({
  environmentId,
  threadId,
  initialTabId,
  onClose,
}: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly initialTabId: string | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const [selectedTabId, setSelectedTabId] = useState(initialTabId);
  const [newTab, setNewTab] = useState(false);
  const [pictureInPicture, setPictureInPicture] = useState(NO_PICTURE_IN_PICTURE);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [temporary, setTemporary] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [viewerSize, setViewerSize] = useState<{ width: number; height: number } | null>(null);
  const streamRef = useRef<PreviewStreamRef>(null);
  const tabs = useListened(solus.browser.changes, () => solus.browser.pagesOf(environmentId));
  useEffect(() => {
    void solus.browser.load(environmentId);
  }, [environmentId]);
  const tab = newTab
    ? null
    : tabs.find((entry) => entry.browserPageId === selectedTabId) ?? latestBrowserPage(tabs, threadId);
  const tabId = tab?.browserPageId ?? null;
  useCopyReferenceTarget("page", tab ? browserPageUrl(tab) : null);
  const selectTab = (next: string) => {
    setPictureInPicture(NO_PICTURE_IN_PICTURE);
    setNewTab(false);
    setSelectedTabId(next);
    setLibraryOpen(false);
    setTemporary(false);
  };
  if (tabId !== null && tabId !== selectedTabId) selectTab(tabId);
  const onPictureInPicture = (state: PreviewPictureInPictureState, detail?: string) => {
    setPictureInPicture({ supported: state.supported, active: state.active });
    if (detail) Dialog.alert(m(msg("Picture in picture is unavailable")), detail);
  };
  const knownPageIds = useRef<ReadonlySet<string>>(new Set());
  const shownPage = useRef(tab);
  useEffect(() => {
    const next = followOpenedPage(tabs, knownPageIds.current, shownPage.current);
    knownPageIds.current = new Set(tabs.map((page) => page.browserPageId));
    if (next) selectTab(next);
  }, [tabs]);
  useEffect(() => {
    shownPage.current = tab;
  }, [tab]);
  const live = (focused && foreground) || pictureInPicture.active;

  const watchNotice = useListened(solus.connections.changes, () =>
    tab ? solus.browser.watchNotice(environmentId, tab) : null,
  );
  const ready =
    streaming && !!tab && watchNotice === null && !tab.devToolsOpen && tab.hostKind !== "none";
  const navigate = (op: import("@solus/contracts/browser-types").BrowserNavigateOp) => {
    if (watchNotice) {
      Dialog.alert(m(msg("Could not use this page")), watchNotice);
      return;
    }
    const work = tab
      ? solus.browser.navigate(environmentId, tab.browserPageId, op)
      : op.kind === "goto"
        ? solus.browser.open(environmentId, op.url, temporary).then(selectTab)
        : null;
    void work?.catch((cause: Error) =>
      Dialog.alert(m(msg("Could not open this address")), cause.message),
    );
  };
  function renderControls() {
    const showPictureInPicture = Platform.OS === "ios" && pictureInPicture.supported;
    return (
      <>
        {showPictureInPicture ? (
          <ControlPill
            icon={{
              ios: pictureInPicture.active ? "pip.exit" : "pip.enter",
              android: "visibility",
            }}
            accessibilityLabel={
              pictureInPicture.active
                ? gt("Exit picture in picture")
                : gt("Picture in picture")
            }
            onPress={() => streamRef.current?.togglePictureInPicture()}
          />
        ) : null}
        {tabs.length > (tab ? 1 : 0) ? (
          <Menu
            accessible
            accessibilityLabel={gt("Tabs", { $context: "browser tabs menu" })}
            accessibilityRole="button"
            actions={tabs.map((entry) => ({
              id: entry.browserPageId,
              title: (entry.temporaryId ? "Private · " : "") + browserPageTitle(entry),
              subtitle: browserPageUrl(entry),
              state: entry.browserPageId === tabId ? "on" : "off",
            }))}
            onPressAction={({ nativeEvent }) => selectTab(nativeEvent.event)}
          >
            <ControlPill
              icon="square.on.square"
              accessibilityLabel={gt("Tabs", { $context: "browser tabs menu" })}
            />
          </Menu>
        ) : null}
        {tab && watchNotice === null ? (
          <BrowserTabMenu
            key={environmentId + tab.browserPageId + loginOrigin(tab.url)}
            hostId={environmentId}
            page={tab}
            selectTab={selectTab}
            onLibrary={() => setLibraryOpen(true)}
            onNewTab={() => {
              setStreaming(false);
              setTemporary(!!tab.temporaryId);
              setNewTab(true);
            }}
            viewerSize={viewerSize}
            streaming={streaming}
            onPaste={ready ? () => streamRef.current?.paste() : undefined}
          />
        ) : !tab ? (
          <Menu
            accessible
            accessibilityLabel={gt("Browser tab options")}
            accessibilityRole="button"
            isAnchoredToRight
            actions={[
              { id: "private", title: "Private", image: "eye.slash", state: temporary ? "on" : "off" },
              libraryAction,
            ]}
            onPressAction={({ nativeEvent }) => {
              if (nativeEvent.event === "private") setTemporary((value) => !value);
              else if (nativeEvent.event === "library") setLibraryOpen(true);
            }}
          >
            <ControlPill icon="ellipsis" accessibilityLabel={gt("Browser tab options")} />
          </Menu>
        ) : null}
        {!watchNotice && (
          <BrowserLibrary
            key={environmentId + threadId + tabId}
            hostId={environmentId}
            sessionId={threadId}
            page={tab}
            open={libraryOpen}
            onDismiss={() => setLibraryOpen(false)}
            onOpen={(url) => navigate({ kind: "goto", url })}
          />
        )}
      </>
    );
  }

  return (
    <SafeAreaView
      edges={["left", "right"]}
      style={{ flex: 1, backgroundColor: themeVariables["--color-sheet-solid"] }}
    >
      <BrowserChrome
        key={tab ? `address:${tab.browserPageId}` : "address"}
        scrollsUnderBar={false}
        bar={{
          url: tab ? browserPageUrl(tab) : "",
          editable: ready || !tab,
          search: true,
          suggestions: live && !libraryOpen && !(tab ? tab.temporaryId : temporary)
            ? (query, top) => (
                <BrowserSuggestions
                  hostId={environmentId}
                  sessionId={threadId}
                  page={tab}
                  query={query}
                  top={top}
                  onOpen={(url) => navigate({ kind: "goto", url })}
                />
              )
            : undefined,
          canGoBack: ready && (tab?.canGoBack ?? false),
          loading: tab?.loadState === "loading",
          onClose,
          onBack: () => navigate({ kind: "back" }),
          onReload: () => navigate({ kind: "reload" }),
          onSubmit: (value) => {
            const url = addressProblem(value) ? null : browserWebUrl(navigableAddress(value));
            if (url === null)
              Dialog.alert(
                m(msg("Could not open this address")),
                m(msg("Enter an http or https URL.")),
              );
            else navigate({ kind: "goto", url });
          },
          trailing: renderControls(),
        }}
      >
        {({ onScrollDirection }) =>
          tab ? (
            live ? (
              <PreviewStreamWebView
                key={`stream:${tab.browserPageId}`}
                hostId={environmentId}
                page={tab}
                ref={streamRef}
                interactive
                background={themeVariables["--color-sheet-solid"]}
                onPictureInPicture={onPictureInPicture}
                onStreamingChange={setStreaming}
                onSize={setViewerSize}
                onScrollDirection={onScrollDirection}
              />
            ) : (
              <View className="flex-1" />
            )
          ) : live ? (
            <BrowserStart
              key={environmentId + threadId}
              hostId={environmentId}
              sessionId={threadId}
              temporary={temporary}
              onOpen={(url) => navigate({ kind: "goto", url })}
            />
          ) : null
        }
      </BrowserChrome>
    </SafeAreaView>
  );
}
