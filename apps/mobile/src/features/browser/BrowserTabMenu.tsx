import { useState } from "react";
import { useListened } from "@solus-mobile/app/app-context";
import { loginOrigin } from "@solus/contracts/browser-passwords";
import type { MenuAction } from "@react-native-menu/menu";
import {
  DEVICE_PRESETS,
  browserZoomOf,
  stepBrowserZoom,
  type BrowserAppearance,
  type BrowserPage,
  type BrowserViewportRequest,
} from "@solus/contracts/browser-types";
import { Alert } from "react-native";

import { solus as app } from "../../runtime";
import { ControlPill } from "../../components/ui/ControlPill";
import { Menu as ControlPillMenu } from "../../components/ui/Menu";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { saveDownload } from "./BrowserPageRequests";
import { BrowserCookieImport } from "./BrowserCookieImport";
import { BrowserPasswords } from "./BrowserPasswords";
import { browserPageUrl } from "./browserPages";

export const libraryAction: MenuAction = {
  id: "library",
  title: "Bookmarks and history",
  image: "bookmark",
};

const APPEARANCES = [
  { id: "system", title: "System" },
  { id: "light", title: "Light" },
  { id: "dark", title: "Dark" },
] as const satisfies ReadonlyArray<{ id: BrowserAppearance; title: string }>;

const PRESETS = (["phone", "tablet", "desktop"] as const).flatMap((group) => {
  const preset = DEVICE_PRESETS.find((candidate) => candidate.group === group);
  return preset
    ? [
        {
          id: `preset:${preset.id}`,
          title: `${group[0]!.toUpperCase()}${group.slice(1)} (${preset.label})`,
          presetId: preset.id,
        },
      ]
    : [];
});

async function showSitePermissions(hostId: string, pageId: string, change?: import("@solus/contracts/browser-types").SiteChange) {
  try {
    const site = await app.browser.sitePermissions(hostId, pageId, change);
    if (!site) return Alert.alert("Site permissions unavailable on this host");
    const devices = ["camera", "microphone", "clipboard"] as const;
    Alert.alert(site.origin, devices.map(device => device + " · " + site[device]).join("\n"), [
      { text: "Reset all", onPress: () => void showSitePermissions(hostId, pageId, {origin:site.origin, device:"all", decision:"ask"}) },
      { text: "Block a device", onPress: () => Alert.alert("Block access", site.origin, devices.map(device => ({
        text: device,
        onPress: () => void showSitePermissions(hostId, pageId, { origin:site.origin, device, decision:"block" }),
      })), {cancelable:true}) },
      { text: "Done" },
    ]);
  } catch (cause) {
    Alert.alert("Site permissions", cause instanceof Error ? cause.message : "Could not load permissions.");
  }
}

export function BrowserTabMenu({
  hostId,
  page,
  streaming,
  viewerSize,
  selectTab,
  onLibrary,
  onNewTab,
  onPaste,
}: {
  readonly hostId: string;
  readonly selectTab: (id: string) => void;
  readonly page: BrowserPage;
  readonly streaming: boolean;
  readonly viewerSize: { readonly width: number; readonly height: number } | null;
  readonly onLibrary: () => void;
  readonly onNewTab: () => void;
  readonly onPaste?: () => void;
}) {
  const { browserPageId } = page;
  const [cookiesOpen, setCookiesOpen] = useState(false);
  const canImport = useListened(app.connections.changes, () =>
    !page.temporaryId && page.target.kind === "url" && app.connections.may(hostId, "host.admin") &&
    !!app.connections.existing(hostId)?.facts.value("serverInfo"),
  );
  const [passwordsOpen, setPasswordsOpen] = useState(false);
  const viewportId =
    page.viewport.mode === "preset" ? `preset:${page.viewport.presetId}` : page.viewport.mode;
  const zoomFactor = browserZoomOf(page);
  const downloads = [...(page.downloads ?? [])].reverse();

  const newTab: MenuAction = { id: "new", title: "New tab", image: "plus" };
  const closeAction: MenuAction = {
    id: "close",
    title: "Close tab",
    image: "xmark",
    attributes: { destructive: true },
  };
  const url = browserPageUrl(page);
  const copyUrlActions: MenuAction[] = url
    ? [{ id: "copy-url", title: "Copy URL", image: "link" }]
    : [];
  const actions: MenuAction[] = [
    newTab,
    ...copyUrlActions,
    libraryAction,
    ...(!page.temporaryId && loginOrigin(page.url)
      ? [{ id: "passwords", title: "Passwords", image: "key" }]
      : []),
    ...(canImport ? [{ id: "cookies", title: "Import cookies", image: "square.and.arrow.down" }] : []),
    { id: "permissions", title: "Site permissions", image: "lock" },
    { id: "duplicate", title: page.temporaryId ? "Duplicate private tab" : "Duplicate tab" },
    ...(page.temporaryId ? [] : [{ id: "private", title: "Open in a private tab" }]),
    ...(onPaste ? [{ id: "paste", title: "Paste", image: "doc.on.clipboard" }] : []),
    { id: "hard-reload", title: "Hard reload", image: "arrow.clockwise.circle" },
    {
      id: "appearance",
      title: "Appearance",
      image: "circle.lefthalf.filled",
      subactions: APPEARANCES.map((option) => ({
        id: `appearance:${option.id}`,
        title: option.title,
        state: option.id === page.appearance ? "on" : "off",
      })),
    },
    {
      id: "zoom",
      title: `Zoom (${Math.round(zoomFactor * 100)}%)`,
      image: "plus.magnifyingglass",
      subactions: [
        {
          id: "zoom:in",
          title: "Zoom in",
          image: "plus.magnifyingglass",
          attributes: { disabled: stepBrowserZoom(zoomFactor, 1) === zoomFactor },
        },
        {
          id: "zoom:out",
          title: "Zoom out",
          image: "minus.magnifyingglass",
          attributes: { disabled: stepBrowserZoom(zoomFactor, -1) === zoomFactor },
        },
        {
          id: "zoom:reset",
          title: "Actual size",
          image: "1.magnifyingglass",
          attributes: { disabled: zoomFactor === 1 },
        },
      ],
    },
    {
      id: "viewport",
      title: "Viewport",
      image: "rectangle.and.arrow.up.right.and.arrow.down.left",
      subactions: [
        {
          id: "viewport:fill",
          title: "Fit to screen",
          state: viewportId === "fill" ? "on" : "off",
          attributes: { disabled: viewerSize === null },
        },
        ...PRESETS.map((option) => ({
          id: `viewport:${option.id}`,
          title: option.title,
          state: option.id === viewportId ? ("on" as const) : ("off" as const),
        })),
      ],
    },
    ...(downloads.length > 0
      ? [
          {
            id: "downloads",
            title: "Downloads",
            image: "arrow.down.circle",
            subactions: downloads.map((download) => ({
              id: `download:${download.downloadId}`,
              title: download.fileName,
            })),
          },
        ]
      : []),
    closeAction,
  ];

  const run = (label: string, change: () => Promise<void>) =>
    void change().catch((cause: unknown) =>
      Alert.alert(label, cause instanceof Error ? cause.message : undefined),
    );
  const close = (force: boolean) =>
    run("Could not close this browser tab", async () => {
      const result = await app.browser.close(hostId, browserPageId, force);
      if (result.closed) return;
      Alert.alert("An agent is using this page", `Closing it stops ${result.agentUse.verb}.`, [
        { text: "Keep open", style: "cancel" },
        { text: "Close anyway", style: "destructive", onPress: () => close(true) },
      ]);
    });

  const onAction = (id: string) => {
    if (id === "permissions") return void showSitePermissions(hostId, browserPageId);
    if (id === "close") return close(false);
    if (id === "copy-url") return copyTextWithHaptic(url, { target: "page URL" });
    if (id === "paste") return onPaste?.();
    if (id === "hard-reload")
      return run("Could not reload the page", () =>
        app.browser.navigate(hostId, browserPageId, { kind: "reload", ignoreCache: true }),
      );
    if (id.startsWith("zoom:")) {
      const next =
        id === "zoom:in"
          ? stepBrowserZoom(zoomFactor, 1)
          : id === "zoom:out"
            ? stepBrowserZoom(zoomFactor, -1)
            : 1;
      return run("Could not zoom the page", () => app.browser.setZoom(hostId, browserPageId, next));
    }
    if (id.startsWith("download:")) {
      const download = downloads.find((candidate) => `download:${candidate.downloadId}` === id);
      if (download)
        void saveDownload((host, file) => app.browser.downloadUrl(host, file), hostId, download);
      return;
    }
    if (id.startsWith("appearance:")) {
      const option = APPEARANCES.find((candidate) => `appearance:${candidate.id}` === id);
      if (option)
        run("Could not change this browser tab", () =>
          app.browser.setAppearance(hostId, browserPageId, option.id),
        );
      return;
    }
    if (!id.startsWith("viewport:")) return;
    const preset = PRESETS.find((candidate) => `viewport:${candidate.id}` === id);
    const request: BrowserViewportRequest | null = preset
      ? { mode: "preset", presetId: preset.presetId }
      : id === "viewport:fill" && viewerSize
        ? { mode: "fill", width: viewerSize.width, height: viewerSize.height }
        : null;
    if (request)
      run("Could not change the viewport", () =>
        app.browser.setViewport(hostId, browserPageId, request),
      );
  };

  return (
    <>
      <ControlPillMenu
        key={streaming ? "streaming" : "idle"}
        accessible
        accessibilityLabel="Browser tab options"
        accessibilityRole="button"
        isAnchoredToRight
        actions={streaming ? actions : [newTab, ...copyUrlActions, libraryAction, closeAction]}
        onPressAction={({ nativeEvent }) => {
          const id = nativeEvent.event;
          if (id === "new") onNewTab();
          else if (id === "library") onLibrary();
          else if (id === "cookies") setCookiesOpen(true);
          else if (id === "passwords") setPasswordsOpen(true);
          else if (id === "duplicate" || id === "private") {
            const temporary = id === "private" || !!page.temporaryId;
            run("Could not open this tab", () => app.browser.openCopy(hostId, page, temporary).then(selectTab));
          } else onAction(id);
        }}
      >
        <ControlPill icon="ellipsis" accessibilityLabel="Browser tab options" />
      </ControlPillMenu>
      {cookiesOpen && canImport && (
        <BrowserCookieImport hostId={hostId} page={page} dismiss={() => setCookiesOpen(false)} />
      )}
      {passwordsOpen && !page.temporaryId && loginOrigin(page.url) && (
        <BrowserPasswords hostId={hostId} page={page} dismiss={() => setPasswordsOpen(false)} />
      )}
    </>
  );
}
