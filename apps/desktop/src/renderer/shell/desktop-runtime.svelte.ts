import { onMount, untrack } from "svelte";

import {
  projectsStore,
  serversStore,
  connectRequestStore,
  seatsStore,
  presenceStore,
  uplinkStore,
  parseRoute,
  runtime,
  listenForProjectDirectory,
  hosts,
} from "@solus/workspace-ui/contexts";
import { atlassianStore } from "@solus/workspace-ui/contexts/atlassian/atlassian.store.svelte";
import { snapshotPersistedTabs } from "@solus/workspace-ui/contexts/workspace/tab-snapshot";

import { toasts } from "@solus/workspace-ui/lib/toasts";
import { focusedOwnerWindow, onEveryDocument } from "@solus/workspace-ui/lib/owner-window";


import { setupAgentEvents } from "@solus/workspace-ui/hooks/agentEvents.svelte";

import { serverConnections } from "@solus/client-core/server-connections";
import { connectionsNav } from "@solus/workspace-ui/components/connections/connections-nav.svelte";
import { forwardedHostsStore } from "@solus/workspace-ui/components/connections/forwarded-hosts.store.svelte";

import { subscribeAllHosts } from "@solus/client-core/host-events";
import { localApi } from "@solus/client-core/local-api";
import { isSolusApiId } from "@solus/contracts/uplink";
import { notificationsStore } from "@solus/workspace-ui/contexts/notifications/notifications.store.svelte";
import { notificationHubStore } from "@solus/workspace-ui/contexts/notifications/notification-hub.store.svelte";
import { browserStore } from "@solus/workspace-ui/contexts/browser/browser.store.svelte";
import { followDeviceRequests } from "@solus/workspace-ui/contexts/devices/device-feature";
import { revealBrowserSurface } from "@solus/workspace-ui/components/browser/lib/surface-reveal";
import { subscribeWorkReviewChanges } from "@solus/workspace-ui/contexts/works/work-review-changes";
import { deliverRecording } from "@solus/workspace-ui/components/browser/lib/recording-actions";

import {
  createReconnectDetector,
  initializeRuntime,
  refreshRuntime,
  refreshTheme,
} from "@solus/workspace-ui/contexts/app/runtime-boot";
import {
  savePersistedTabsDebounced,
  flushPersistedTabs,
  savePersistedSessionDraftsDebounced,
  flushPersistedSessionDrafts,
  patchActiveDraft,
  flushDrafts,
  type PersistedTabs,
} from "@solus/workspace-ui/contexts/workspace/tab-persistence";

import { KEYBINDINGS } from "@solus/workspace-ui/lib/keybindings/manifest";
import {
  defaultCombo,
  eventMatches,
} from "@solus/workspace-ui/lib/keybindings/match";

import {
  dictation,
  isDictationTarget,
} from "@solus/workspace-ui/lib/dictation.svelte";

import {
  identifyHost,
  initAnalytics,
  registerSuperProps,
  setAnalyticsBlockedByPolicy,
  setAnalyticsEnabled,
  track,
} from "@solus/workspace-ui/lib/analytics";
import type { createAppCore } from "@solus/workspace-ui/contexts/app/app-core";
import { checkoutGit, checkoutPlace, runHost } from "@solus/workspace-ui/contexts/workspace/run-location";
type DesktopAppCore = ReturnType<typeof createAppCore>;
export function installDesktopRuntime(core: DesktopAppCore) {
  const {
    settings,
    sessionEnvironmentStore,
    pullRequests,
    session,
    sessionSidebarStore,
  } = core;

  session.lifecycle.hydrateAgentsFromCache();
  session.bootstrap.materializeTabs();

  let analyticsStarted = $state(false);
  $effect(() => {
    const fact = hosts.device?.policy;
    if (fact?.state !== "ready") return;
    const managedOff = fact.value.hostSetting("analyticsEnabled")?.value === false;
    setAnalyticsBlockedByPolicy(managedOff);
    untrack(() => {
      const consented = settings.clientAnalyticsEnabled === true;
      if (analyticsStarted) {
        setAnalyticsEnabled(consented && !managedOff);
        return;
      }
      if (managedOff) return;
      analyticsStarted = true;
      initAnalytics({ enabled: consented, platform: "desktop", viewMode: "wide" });
      track("app_opened", {});
    });
  });

  $effect(() => {
    if (!analyticsStarted) return;
    const hostId = serversStore.activeTarget?.hostId;
    const appVersion = hosts.get(serversStore.activeServerId)?.capabilityRecord?.version;
    if (!hostId || !appVersion) return;
    identifyHost(hostId);
    registerSuperProps({ app_version: appVersion });
  });

  $effect(() => {
    if (session.lifecycle.hydrating) return;
    const tabs = snapshotPersistedTabs(session);
    const snapshot: PersistedTabs = {
      version: 3,
      activeTabId: session.activeTabId,
      tabOrder: [...session.tabOrder],
      tabs,
      location: session.router.serialized,
      strips: session.router.persistedStrips,
    };
    savePersistedTabsDebounced(snapshot);
  });

  $effect(() => {
    if (session.lifecycle.hydrating) return;
    savePersistedSessionDraftsDebounced(session.drafts.sessionDraftsSnapshot);
  });

  $effect(() => {
    if (session.lifecycle.hydrating) return;
    const activeId = session.activeTabId;
    const tabText = session.sessionFor(activeId)?.prompt.text ?? "";
    const activeInputText = session.activeInput.text;
    patchActiveDraft(activeId, tabText, activeInputText);
  });

  $effect(() => {
    const flush = () => {
      flushDrafts();
      flushPersistedTabs();
      flushPersistedSessionDrafts();
      projectsStore.flush();
    };
    const handlePageHide = (event: PageTransitionEvent) => {
      flush();
      if (!event.persisted) dictation.dispose();
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      flush();
      window.removeEventListener("pagehide", handlePageHide);
    };
  });

  setupAgentEvents(session);
  session.onTurnSettled = (sessionId, cwd) => {
    const sess = session.sessions.byId[sessionId];
    const tabId = session.tabIdForSession(sessionId);
    const gitCwd = checkoutGit(sess?.run)?.worktreePath ?? cwd;
    if (!gitCwd || !tabId) return;
    void sessionEnvironmentStore.refreshEnvironment(session, {
      sourceId: tabId,
      cwd: gitCwd,
      level: "status",
      force: false,
    });
  };

  onMount(() => {
    refreshTheme(settings.setSystemTheme.bind(settings));
    const unsub = window.solusNative.onThemeChange((isDark: boolean) =>
      settings.setSystemTheme(isDark),
    );
    return unsub;
  });

  onMount(() => initializeRuntime(session, sessionSidebarStore));

  const detectReconnect = createReconnectDetector(
    serversStore.activeReadiness.readiness,
  );
  $effect(() => {
    const reconnected = detectReconnect(
      serversStore.activeReadiness.readiness,
    );
    untrack(() => {
      if (reconnected) {
        refreshTheme(settings.setSystemTheme.bind(settings));
        const activeServerId = serversStore.activeServerId;
        if (activeServerId) sessionEnvironmentStore.invalidateRegistrationsForHost(activeServerId);
        refreshRuntime(session, sessionSidebarStore);
      }
    });
  });

  onMount(() => {
    const unsubscribe = window.solusNative?.onOpenRoute?.((serialized) => {
      const route = parseRoute(serialized);
      if (route) session.openRoute(route);
    });
    return () => unsubscribe?.();
  });

  onMount(() => {
    return localApi.onWorkspaceRequest?.((request) => {
      if (request.kind === "add-host") serversStore.openAddServer(request.address ?? "", "address");
      else session.openRoute({ name: "settings", params: { tab: "account" } });
    });
  });

  onMount(() => {
    let stop: (() => void) | null = null;
    let isMounted = true;
    void Promise.all([
      import("@solus/workspace-ui/contexts/apps/app-desktop-follower"),
      import("@solus/workspace-ui/contexts/apps/app-shortcuts.store.svelte"),
      import("@solus/workspace-ui/lib/sidebar-places"),
    ]).then(([{ AppDesktopFollower }, { appShortcutsStore }, { appPinOf }]) => {
      if (!isMounted) return;
      stop = new AppDesktopFollower({
        shortcuts: appShortcutsStore,
        answeredApps: async () => (await localApi.appPermissions?.()) ?? [],
        hostKeyOf: (serverId) => appPinOf(serverId, "", serversStore.hostFor(serverId)).host,
        readyHosts: () => serverConnections.serverIds().filter((serverId) => !isSolusApiId(serverId) && serverConnections.readinessFor(serverId).readiness === "ready"),
        appList: (serverId) => serverConnections.apiFor(serverId).appList(),
        onAppsChanged: (listener) => subscribeAllHosts("apps.changed", listener),
        onHostReady: (listener) =>
          serverConnections.onReadinessChange((serverId, readiness) => {
            if (readiness === "ready" && !isSolusApiId(serverId)) listener(serverId);
          }),
      }).start();
    });
    return () => {
      isMounted = false;
      stop?.();
    };
  });

  onMount(() => notificationHubStore.start());

  onMount(() => {
    return notificationsStore.start({
      preferences: () => settings.notifications,
      hostDisplay: (serverId) => {
        const host = serversStore.hostFor(serverId);
        const display: import("@solus/workspace-ui/contexts/notifications/notifications.store.svelte").NotificationHostDisplay =
          {
            label: host?.label ?? "this host",
            isPrimary: serverConnections.defaultServerId() === serverId,
          };
        if (host && "hostId" in host && host.hostId) {
          display.hostId = host.hostId;
        }
        return display;
      },
      isSessionFocused: (serverId, sessionId) =>
        (session.sessionWindows.isOpen(sessionId)
          ? session.sessionWindows.hasFocus(sessionId)
          : document.visibilityState === "visible" && document.hasFocus()) &&
        session.isSessionVisibleOnHost(serverId, sessionId),
      openRoute: (serialized) => {
        const route = parseRoute(serialized);
        if (route) session.openRoute(route);
      },
    });
  });

  onMount(() =>
    untrack(() => {
      const unsubSessions = session.sessions.subscribe();
      const unsubSessionViews =
        sessionSidebarStore.subscribeSessionViews();
      const unsubProjectDirectory = listenForProjectDirectory();
      const unsubAutomations = subscribeAllHosts(
        "automation.changed",
        (serverId, event) => {
          session.automationsStore.applyChange(serverId, event);
          if (event.kind === "run-finished" && event.run.status === "failed") {
            toasts.error(`Automation "${event.automation.name}" failed`, {
              action: {
                label: "View",
                onAction: () => session.openAutomations(event.automation.id),
              },
            });
          }
        },
      );
      const unsubWorkReviews = subscribeWorkReviewChanges(session.worksStore, (workId) => session.openWork(workId));
      const unsubAnnotations = subscribeAllHosts(
        "annotations.changed",
        (serverId, change) => {
          if (change.kind === "work")
            void session.worksStore.loadAnnotations(change.targetId, serverId);
          else
            void session.planStore.hydrateAnnotations(
              change.targetId,
              serverId,
            );
        },
      );
      browserStore.onSurfaceRequested = (key, sessionId) => revealBrowserSurface(session, key, sessionId);
      browserStore.onRecordingSaved = (serverId, result) =>
        deliverRecording(session, serverId, result);
      const unsubBrowser = browserStore.subscribe();
      const unsubDevices = followDeviceRequests(session);
      const unsubGuideStatus = pullRequests.guides.subscribe();
      const unsubConnectRequests = connectRequestStore.listen();
      const unsubSeats = seatsStore.listen();
      const unsubPresence = presenceStore.listen();
      const unsubUplink = uplinkStore.listen();
      const deviceHostId = hosts.device?.id;
      forwardedHostsStore.onNeedsAuth = (serverId, host) => {
        toasts.info(`${host.label} needs its SSH password`, {
          description: "Solus keeps it in memory only, so it asks again after a restart.",
          duration: 10_000,
          action: {
            label: "Enter password",
            onAction: () => {
              session.showSettings("api-access", "click");
              connectionsNav.open(serverId, "access");
            },
          },
        });
      };
      const unsubForwarded = deviceHostId ? forwardedHostsStore.watch(deviceHostId) : () => {};
      const unsubAtlassian = atlassianStore.listenForOAuthCompletion();
      const unsubShown = window.solusNative.onWindowShown(() => {
        const run = session.sessionFor(session.activeTabId)?.run ?? session.defaultRunConfig;
        const cwd = checkoutGit(run)?.worktreePath ?? checkoutPlace(run)?.path;
        if (cwd)
          void sessionEnvironmentStore.refreshEnvironment(session, {
            sourceId: session.activeTabId,
            cwd,
            level: "status",
            force: false,
          });
      });
      return () => {
        unsubSessions();
        unsubSessionViews();
        unsubAutomations();
        unsubWorkReviews();
        unsubAnnotations();
        browserStore.onSurfaceRequested = null;
        browserStore.onRecordingSaved = null;
        unsubBrowser();
        unsubDevices();
        unsubGuideStatus();
        unsubConnectRequests();
        unsubSeats();
        unsubUplink();
        unsubForwarded();
        unsubPresence();
        unsubProjectDirectory();
        unsubAtlassian();
        unsubShown();
      };
    }),
  );

  $effect(() => presenceStore.reportWorkspaceFocus(session));
  $effect(() => presenceStore.syncFollow(session));

  $effect(() => {
    let lastSourceTabId: string | null = null;
    const pushSourceTabId = (sourceTabId: string | null) => {
      if (sourceTabId === lastSourceTabId) return;
      lastSourceTabId = sourceTabId;
      localApi.setQuoteContext(sourceTabId);
    };
    const conversationTabIdOf = (el: Element | null | undefined) =>
      el?.closest<HTMLElement>(".conversation-selectable")?.dataset
        .conversationTabId ?? null;
    const pushSelectedTab = (ownerDocument: Document) => {
      const sel = ownerDocument.getSelection();
      let sourceTabId: string | null = null;
      if (
        sel &&
        !sel.isCollapsed &&
        sel.rangeCount > 0 &&
        sel.toString().trim()
      ) {
        const node = sel.getRangeAt(0).commonAncestorContainer;
        sourceTabId = conversationTabIdOf(
          node instanceof Element ? node : node.parentElement,
        );
      }
      pushSourceTabId(sourceTabId);
    };
    const onContextMenu = (event: MouseEvent) => {
      pushSourceTabId(
        event.target instanceof Element ? conversationTabIdOf(event.target) : null,
      );
    };
    const stopFollowing = onEveryDocument((ownerDocument) => {
      const onSelectionChange = () => pushSelectedTab(ownerDocument);
      ownerDocument.addEventListener("selectionchange", onSelectionChange);
      ownerDocument.addEventListener("contextmenu", onContextMenu, true);
      return () => {
        ownerDocument.removeEventListener("selectionchange", onSelectionChange);
        ownerDocument.removeEventListener("contextmenu", onContextMenu, true);
      };
    });
    return () => {
      stopFollowing();
      localApi.setQuoteContext(null);
    };
  });

  $effect(() =>
    localApi.onAskSelectionInNewSession((text, sourceTabId) => {
      void session
        .opening.askInNewSession(sourceTabId, text)
        .catch(() => toasts.error("Couldn't start a new session"));
    }),
  );

  $effect(() =>
    localApi.onOpenSelectedLink((url, sourceTabId) => {
      const serverId = runHost(session.sessionFor(sourceTabId)?.run);
      if (!serverId) return;
      void session.openUrlInBrowser(url, serverId).catch((error) => {
        toasts.error("Couldn't open the link", {
          description: error instanceof Error ? error.message : String(error),
        });
      });
    }),
  );

  $effect(() => {
    const handleVoiceKey = (e: KeyboardEvent) => {
      const combo =
        settings.keybindings["voice.toggle-recorder"] ??
        defaultCombo(KEYBINDINGS["voice.toggle-recorder"]);
      if (e.repeat || !eventMatches(e, combo)) return;
      e.preventDefault();
      if (dictation.toggleFocusedRecorder(focusedOwnerWindow()?.document.activeElement ?? null)) {
        e.stopImmediatePropagation();
      }
    };
    return onEveryDocument((ownerDocument) => {
      ownerDocument.addEventListener("keydown", handleVoiceKey, true);
      return () => ownerDocument.removeEventListener("keydown", handleVoiceKey, true);
    });
  });

  $effect(() => {
    const handleFocusIn = (event: FocusEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (isDictationTarget(target)) dictation.focusGained(target);
    };
    const handleFocusOut = (event: FocusEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (isDictationTarget(target)) dictation.focusLost(target);
    };
    return onEveryDocument((ownerDocument) => {
      ownerDocument.addEventListener("focusin", handleFocusIn);
      ownerDocument.addEventListener("focusout", handleFocusOut);
      return () => {
        ownerDocument.removeEventListener("focusin", handleFocusIn);
        ownerDocument.removeEventListener("focusout", handleFocusOut);
      };
    });
  });

  $effect(() => {
    const target = dictation.mode === "insert" ? dictation.target : null;
    const state = dictation.starting ? "recording" : dictation.state;
    if (!target || state === "idle") return;
    if (
      target.parentElement?.matches(
        '[data-slot="input-wrap"], [data-slot="textarea-wrap"]',
      )
    ) {
      return;
    }
    target.dataset.solusVoiceState = state;
    return () => delete target.dataset.solusVoiceState;
  });

  dictation.configure(
    () => settings.vadSilenceMs,
    () => settings.voiceModeEnabled,
    () => hosts.transcription?.voiceReady ?? false,
  );
}
