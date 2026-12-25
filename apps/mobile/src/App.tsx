import { startSolus, useSolusShellCachesRead } from "./runtime";
import { hostsState } from "./features/layout/workspace/host-stores";
import * as Linking from "expo-linking";
import * as SplashScreen from "expo-splash-screen";
import { requireNativeModule } from "expo";
import { useLocale } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Appearance, Platform, StatusBar } from "react-native";
import { markStart } from "@solus-mobile/lib/start-trace";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import {
  CommonActions,
  createPathConfigForStaticNavigation,
  createStaticNavigation,
  getActionFromState,
  getStateFromPath,
  type NavigationAction,
  type NavigationState,
} from "@react-navigation/native";

import { ThreadArrangementHost } from "./features/threads/ThreadArrangementSheet";
import * as Dialog from "./components/ui/Dialog";
import { ConnectDeviceApprovalCoordinator } from "./features/connection/ConnectDeviceApprovalCoordinator";
import {
  presentPendingIncomingShare,
  pruneIncomingShareImports,
  startIncomingShareInbox,
} from "./features/sharing/IncomingShareProvider";
import {
  installAgentNotificationNavigation,
  setAgentNotificationPathname,
} from "./features/agent-awareness/notificationNavigation";
import {
  installAppShortcuts,
  republishAppShortcuts,
  recordAppShortcutNavigationState,
} from "./features/shortcuts/appShortcutsRuntime";
import {
  AppearancePreferencesProvider,
  installAppearanceRuntime,
  useAppearancePreferences,
} from "./features/settings/appearance/AppearancePreferencesProvider";
import { RootStack, workspaceLocationFromState } from "./Stack";
import { I18nProvider } from "./i18n/I18nProvider";
import { DEFAULT_LOCALE } from "./i18n/locales";
import { OverlayPortalHost } from "./components/ui/OverlayPortal";
import { shouldHandleAppLink, restoreDraftLinkState } from "./lib/appLinking";
import {
  pairingFormLinkAction,
  startDevAutoConnect,
  withoutPairingTarget,
} from "./features/connection/devAutoConnect";
import {
  resolvePendingNewTaskPromptLink,
  takeNewTaskPromptLink,
} from "./features/prompt-links/newTaskPromptLink";
import {
  resolvePendingThreadPromptLink,
  takeThreadPromptLink,
} from "./features/prompt-links/threadPromptLink";
import {
  disposeOnFoundationReplace,
  type FoundationHotModule,
} from "./lib/foundation-fast-refresh";
import { useMobileNavigationTheme } from "./lib/useMobileNavigationTheme";
import { installUiRuntimeMemoryWarningGc } from "./lib/useUiRuntimeMemoryWarningGc";
import { GlobalVoiceInputControl } from "./features/voice-input/GlobalVoiceInputControl";
import {
  launchSplashHomeRowsPending,
  settleLaunchSplashHomeRows,
  splashCanHide,
  useLaunchSplashHomeRowsPending,
} from "./features/home/home-launch-splash";
import {
  restoreSettingsLinkState,
  settingsLinkAction,
} from "./features/settings/settings-navigation";
import {
  hydrateWorkspaceSelections,
  launchWorkspaceURL,
  recordWorkspaceSelections,
  settingsLinkPage,
} from "./features/layout/workspace/workspace-selection-store";
import { workspaceDetailLinkAction } from "./features/layout/workspace/workspace-detail-selection";
import { NativeLayoutMetricsProvider } from "./native/native-layout-metrics";
import {
  attachRootNavigation,
  flushRootNavigationQueue,
  linkToRootPath,
  rootNavigationRef,
} from "./lib/rootNavigation";
import { installAppUpdateChecks } from "./features/updates/app-updates";
import { appSignInLinkOf } from "@solus-mobile/features/settings/app-sign-in";
import { AppSignInCoordinator } from "./features/settings/outside-apps/AppSignInSheet";

import "../global.css";

void SplashScreen.preventAutoHideAsync().catch(() => {});
markStart("app_module");

const SPLASH_FADE_MS = 300;
SplashScreen.setOptions({ fade: true, duration: SPLASH_FADE_MS });
void AccessibilityInfo.isReduceMotionEnabled().then(
  (reduceMotion) => { if (reduceMotion) SplashScreen.setOptions({ fade: false }); },
  () => {},
);
void hydrateWorkspaceSelections();

const linkingConfig = {
  initialRouteName: "Home",
  screens: createPathConfigForStaticNavigation(RootStack, { initialRouteName: "Home" }) ?? {},
} as const;

function getAppStateFromPath(path: string, options: Parameters<typeof getStateFromPath>[1]) {
  const state = restoreSettingsLinkState(
    restoreDraftLinkState(getStateFromPath(path, options), path),
    settingsLinkPage(),
  );
  return startDevAutoConnect(withoutPairingTarget(takeNewTaskPromptLink(takeThreadPromptLink(state))));
}

const appLinking = {
  prefixes: [Linking.createURL("/"), "solus://", "solus-dev://", "solus-preview://"],
  config: { initialRouteName: "Home" },
  filter: (url: string) => !appSignInLinkOf(url) && shouldHandleAppLink(url),
  getInitialURL: async () => {
    const url = await Linking.getInitialURL();
    return url && !appSignInLinkOf(url) ? url : await launchWorkspaceURL();
  },
  getActionFromState: (
    state: Parameters<typeof getActionFromState>[0],
    options: Parameters<typeof getActionFromState>[1],
  ): ReturnType<typeof getActionFromState> => {
    const current = rootNavigationRef.isReady() ? rootNavigationRef.getRootState() : undefined;
    return (
      (workspaceDetailLinkAction(state) as ReturnType<typeof getActionFromState>) ??
      pairingFormLinkAction(state, current) ??
      settingsLinkAction(state, current) ??
      getActionFromState(state, options)
    );
  },
  getStateFromPath: getAppStateFromPath,
};

function appLinkAction(href: string): NavigationAction {
  const state = getAppStateFromPath(href, linkingConfig);
  if (!state) throw new Error(`Failed to parse the href to a navigation state (${href}).`);
  return appLinking.getActionFromState(state, linkingConfig) ?? CommonActions.reset(state);
}

function linkToAppPath(href: string): void {
  linkToRootPath(href, appLinkAction);
}

const Navigation = createStaticNavigation(RootStack);

function handleNavigationStateChange(state: NavigationState | undefined): void {
  recordWorkspaceSelections(state);
  presentPendingIncomingShare();
  resolvePendingNewTaskPromptLink(state);
  resolvePendingThreadPromptLink(state);
  if (!state) return;
  if (state.routes[state.index]?.name !== "Home") settleLaunchSplashHomeRows();
  setAgentNotificationPathname(workspaceLocationFromState(state).pathname);
  recordAppShortcutNavigationState(state);
  pruneIncomingShareImports(state);
}

function handleNavigationReady(): void {
  handleNavigationStateChange(rootNavigationRef.getRootState());
  flushRootNavigationQueue();
}

declare const module: { readonly hot?: FoundationHotModule } | undefined;

function installAfterFirstPaint(install: () => () => void): () => void {
  let disposed = false;
  let disposeInstalled: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  const run = () => {
    if (disposed) return;
    disposeInstalled = install();
  };
  if ("requestAnimationFrame" in globalThis) {
    frame = requestAnimationFrame(() => {
      frame = undefined;
      timer = setTimeout(run, 0);
    });
  } else {
    timer = setTimeout(run, 0);
  }
  return () => {
    disposed = true;
    if (frame !== undefined && "cancelAnimationFrame" in globalThis) cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
    disposeInstalled?.();
  };
}

const appServiceDisposers = [
  startSolus((error) => hostsState.settleStartup(error)),
  installUiRuntimeMemoryWarningGc(),
  installAppearanceRuntime(),
  startIncomingShareInbox(),
  installAgentNotificationNavigation(linkToAppPath),
  installAppShortcuts(linkToAppPath),
  installAfterFirstPaint(() => installAppUpdateChecks()),
];
disposeOnFoundationReplace(typeof module === "undefined" ? undefined : module.hot, () => {
  for (const dispose of appServiceDisposers) dispose();
});


const SPLASH_WAIT_MS = 1_500;

function SplashScreenCoordinator() {
  const { isReady, themeMode, themeAppearance } = useAppearancePreferences();
  const shellCachesRead = useSolusShellCachesRead();
  const homeRowsPending = useLaunchSplashHomeRowsPending();
  const [waitEnded, setWaitEnded] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setWaitEnded(true), SPLASH_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const canHide = splashCanHide({
      preferencesReady: isReady,
      shellCachesRead,
      homeRowsPending: homeRowsPending || launchSplashHomeRowsPending(),
      waitEnded,
    });
    if (!canHide || hidden) return;
    settleLaunchSplashHomeRows();
    markStart(waitEnded ? "splash_hide_limit" : "splash_hide");
    SplashScreen.hide();
    setHidden(true);
  }, [isReady, shellCachesRead, homeRowsPending, waitEnded, hidden]);

  // iOS draws the splash with the window's appearance until the fade starts.
  const applyAppearance = Platform.OS !== "ios" || hidden;
  useEffect(() => {
    if (applyAppearance) Appearance.setColorScheme(themeMode === "system" ? "unspecified" : themeMode);
  }, [applyAppearance, themeMode]);

  return applyAppearance ? (
    <StatusBar barStyle={themeAppearance === "dark" ? "light-content" : "dark-content"} />
  ) : null;
}

function QuickActionsLanguage() {
  const locale = useLocale();
  const publishedLocale = useRef(DEFAULT_LOCALE);
  useEffect(() => {
    if (Platform.OS !== "android" || publishedLocale.current === locale) return;
    publishedLocale.current = locale;
    republishAppShortcuts();
  }, [locale]);
  return null;
}

export default function App() {
  return (
    <AppearancePreferencesProvider>
      <I18nProvider>
        <AppContent />
      </I18nProvider>
    </AppearancePreferencesProvider>
  );
}

function AppContent() {
  const { themeAppearance } = useAppearancePreferences();
  const navigationTheme = useMobileNavigationTheme();

  useEffect(() => {
    if (Platform.OS !== "android") return;
    void requireNativeModule<{ setNavigationBarStyle(light: boolean): Promise<void> }>(
      "T3NativeControls",
    ).setNavigationBarStyle(themeAppearance === "light");
  }, [themeAppearance]);

  return (
    <>
      <SplashScreenCoordinator />
      <QuickActionsLanguage />
      <GestureHandlerRootView className="flex-1">
        <KeyboardProvider statusBarTranslucent>
          <SafeAreaProvider>
            <GlobalVoiceInputControl>
              <NativeLayoutMetricsProvider>
                <Navigation
                  ref={attachRootNavigation}
                  linking={appLinking}
                  onReady={handleNavigationReady}
                  theme={navigationTheme}
                  onStateChange={handleNavigationStateChange}
                />
                <Dialog.Host />
                <ConnectDeviceApprovalCoordinator />
                <AppSignInCoordinator />
                <ThreadArrangementHost />
              </NativeLayoutMetricsProvider>
            </GlobalVoiceInputControl>
            <OverlayPortalHost />
          </SafeAreaProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </>
  );
}
