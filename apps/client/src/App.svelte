<script lang="ts">
  import { followAccountTheme } from "./lib/account-theme.svelte";
  import LazyDialog from "@solus/workspace-ui/components/pickers/LazyDialog.svelte";
  import LoadingCover from "@solus/workspace-ui/components/onboarding/LoadingCover.svelte";
  import { hostUpdatesStore } from "@solus/workspace-ui/contexts/updates/host-updates.store.svelte";
  import { onMount, untrack } from "svelte";
  import SessionLinkPrompts from "@solus/workspace-ui/components/session/SessionLinkPrompts.svelte";
  import OutsideAppsCopyFallbackHost from "@solus/workspace-ui/components/connections/outside-apps/OutsideAppsCopyFallbackHost.svelte";
  import { outsideApps } from "@solus/workspace-ui/components/connections/outside-apps/outside-apps.svelte";
  import { appSignInFromSearch, searchWithoutAppSignIn } from "@solus/workspace-ui/components/connections/lib/app-sign-in";
  import { sharingAccessRoute } from "@solus/workspace-ui/components/connections/lib/sharing-access";
  import BackgroundSessionAnnouncer from "@solus/workspace-ui/components/notifications/BackgroundSessionAnnouncer.svelte";
  import { Download as DownloadSimpleIcon } from "@lucide/svelte";
  import { setPopoverLayer } from "@solus/workspace-ui/components/popoverLayer.svelte";
  import {
    savePersistedTabs,
    saveDraftsDebounced,
    flushDrafts,
    savePersistedSessionDraftsDebounced,
    flushPersistedSessionDrafts,
    type PersistedTabs,
  } from "@solus/workspace-ui/contexts/workspace/tab-persistence";
  import { snapshotPersistedTabs } from "@solus/workspace-ui/contexts/workspace/tab-snapshot";
  import { nextPermissionMode } from "@solus/workspace-ui/contexts/workspace/run-config";
  import { setupAgentEvents } from "@solus/workspace-ui/hooks/agentEvents.svelte";
  import {
    createReconnectDetector,
    initializeRuntime,
    refreshRuntime,
  } from "@solus/workspace-ui/contexts/app/runtime-boot";
  import { createAppCore } from "@solus/workspace-ui/contexts/app/app-core";
  import {
    hosts,
    parseRoute,
    serversStore,
  } from "@solus/workspace-ui/contexts";
  import { toasts } from "@solus/workspace-ui/lib/toasts";
  import { browserStore } from "@solus/workspace-ui/contexts/browser/browser.store.svelte";
  import { followDeviceRequests } from "@solus/workspace-ui/contexts/devices/device-feature";
  import { revealBrowserSurface } from "@solus/workspace-ui/components/browser/lib/surface-reveal";
  import { subscribeWorkReviewChanges } from "@solus/workspace-ui/contexts/works/work-review-changes";
  import { deliverRecording } from "@solus/workspace-ui/components/browser/lib/recording-actions";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { subscribeAllHosts } from "@solus/client-core/host-events";
  import { notificationsStore } from "@solus/workspace-ui/contexts/notifications/notifications.store.svelte";
  import { notificationHubStore } from "@solus/workspace-ui/contexts/notifications/notification-hub.store.svelte";
  import { openProjectStore } from "@solus/workspace-ui/components/servers/open-project.store.svelte";
  import type { ProjectRef } from "@solus/workspace-ui/contexts/projects/project-catalog";
  import { hostOnboardingStore } from "@solus/workspace-ui/components/servers/host-onboarding.store.svelte";
  import { cloudOnboardingStore } from "@solus/workspace-ui/components/onboarding/cloud-onboarding.store.svelte";
  import { pageHostStore } from "@solus/workspace-ui/components/onboarding/page-host.store.svelte";
  import { skipsOnboarding } from "@solus/workspace-ui/components/onboarding/lib/skip-onboarding";
  import { ACCOUNT_SHELL } from "@solus/contracts/account-web";
  import { webState } from "./lib/web-state.svelte";
  import {
    useKeybinding,
    installGlobalDispatcher,
  } from "@solus/workspace-ui/lib/keybindings/use-keybinding.svelte";
  import { requestInputFocus } from "@solus/workspace-ui/lib/inputFocus";
  import {
    identifyInstallation,
    initAnalytics,
    registerSuperProps,
    setAnalyticsBlockedByPolicy,
  setAnalyticsEnabled,
    track,
  } from "@solus/workspace-ui/lib/analytics";
    import * as Tooltip from "@solus/workspace-ui/components/ui/tooltip";
  import { afterPaint } from "@solus/workspace-ui/lib/after-paint";
  const commandPaletteModules = afterPaint().then(() => Promise.all([
    import("@solus/workspace-ui/components/command-palette/CommandPalette.svelte"),
    import("./lib/palette-commands"),
  ]));
  import { activeSessionShareTarget, connectRequestStore, listenForProjectDirectory, logShareDialog, presenceStore, projectsStore, seatsStore, sharesStore, uplinkStore } from "@solus/workspace-ui/contexts";
  import { openChatDraft } from "@solus/workspace-ui/contexts/workspace/new-chat";
  import { createWebAttachments } from "./components/input/lib/attachments";
  import { createProjectPicker } from "@solus/workspace-ui/components/servers/project-picker.svelte";
  import { hostSetupStore } from "@solus/workspace-ui/components/servers/host-setup.store.svelte";
  import WebLayout from "./shell/WebLayout.svelte";
  import { WebShell } from "./shell/web-shell.svelte";

  let { servingHostPairAddress }: { servingHostPairAddress?: string } = $props();

  const shell = new WebShell();
  const skipOnboarding = skipsOnboarding(window.location.search, window);

  const {
    settings,
    sessionSidebarStore,
    session,
    agent,
    keybindings,
  } = createAppCore(shell);

  followAccountTheme(settings);
  const projectPicker = createProjectPicker(session);

  // A bare host has no commit identity; this client's Run on host has the
  // obvious prefill, so it is read once the Open project flow is on screen.
  const identityServerId = $derived(
    openProjectStore.isOpen ? serverConnections.runOnHostId() : null,
  );
  const localGitIdentity = $derived(
    identityServerId ? hostSetupStore.readinessByHost[identityServerId]?.git.identity ?? null : null,
  );
  $effect(() => {
    const serverId = identityServerId;
    if (!serverId) return;
    untrack(() => {
      if (!hostSetupStore.hasProbed(serverId)) void hostSetupStore.probeHost(serverId);
    });
  });
  const { attachFile: handleAttachFile, attachFiles: handleAttachFiles } = createWebAttachments(session);

  // Analytics starts only once the policy of the host that served this client is
  // read: a policy that turns analytics off wins over the person's consent
  // (plans/030 §5.4). A remote host's policy does not change this choice.
  let analyticsStarted = $state(false);
  $effect(() => {
    const fact = hosts.get(serverConnections.defaultServerId())?.policy;
    if (fact?.state !== "ready") return;
    const managedOff = fact.value.hostSetting("analyticsEnabled")?.value === false;
    setAnalyticsBlockedByPolicy(managedOff);
    untrack(() => {
      // Undecided consent stays off until the person chooses (plans/018 §3.1).
      const consented = settings.clientAnalyticsEnabled === true;
      if (analyticsStarted) {
        setAnalyticsEnabled(consented && !managedOff);
        return;
      }
      if (managedOff) return;
      analyticsStarted = true;
      initAnalytics({ enabled: consented, platform: "web-desktop", viewMode: "wide" });
      track("app_opened", {});
    });
  });

  $effect(() => {
    if (!analyticsStarted) return;
    // The version of the host that served this client: the window's primary.
    const appVersion = hosts.get(serverConnections.defaultServerId())?.capabilityRecord?.version;
    if (appVersion) registerSuperProps({ app_version: appVersion });
  });

  $effect(() => {
    if (!analyticsStarted) return;
    const installationId = serversStore.activeTarget?.installationId;
    if (installationId) identifyInstallation(installationId);
  });

  session.lifecycle.hydrateAgentsFromCache();
  session.bootstrap.materializeTabs();
  // The web shell has an address bar, so the location is mirrored into it: the
  // destination, the companion strip, and the focused pane are in the URL, which is what makes
  // a workspace shareable and browser-back meaningful here.
  const isAccountOrigin = !!document.querySelector(`meta[name="${ACCOUNT_SHELL.marker}"]`);
  session.router.bindAddressBar(isAccountOrigin);
  session.bootstrap.reconcileReloadLocation();

  // Persist open-tab snapshot to localStorage so it survives refresh and cold restarts.
  // Reads only the persisted fields, so it won't re-run on message streaming.
  // Skipped while bootstrap is in progress so an empty initial state doesn't clobber saved data.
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
    savePersistedTabs(snapshot);
  });

  // Unsent input drafts persist separately on a debounce. This effect re-runs on
  // every keystroke but only collects strings — no object spreads, no I/O until
  // the debounce settles — so the structural snapshot above stays keystroke-free.
  $effect(() => {
    if (session.lifecycle.hydrating) return;
    const tabs: Record<string, string> = {};
    for (const tabId of session.tabOrder) {
      const sess = session.sessionFor(tabId);
      if (sess) tabs[tabId] = sess.prompt.text;
    }
    saveDraftsDebounced({ activeInputText: session.activeInput.text, tabs });
  });

  // Session drafts persist on their own key: they have no tab to ride, and a
  // prompt the user already wrote must survive a reload. The web client
  // restores from this key (materializeTabs), so it must write it too.
  $effect(() => {
    if (session.lifecycle.hydrating) return;
    savePersistedSessionDraftsDebounced(session.drafts.sessionDraftsSnapshot);
  });

  // Flush pending drafts before the window unloads so the latest keystrokes survive.
  onMount(() => {
    const flush = () => {
      flushDrafts();
      flushPersistedSessionDrafts();
      projectsStore.flush();
    };
    window.addEventListener("pagehide", flush);
    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
    };
  });

  setupAgentEvents(session);

  let overlayEl: HTMLElement | null = $state(null);
  setPopoverLayer({
    get el() {
      return overlayEl;
    },
  });
  serversStore.init();

  // `?approveApp=<requestId>&host=<hostId>`: an app's sign-in link in the form a
  // browser can open (it cannot take `solus://approve-app`). Shown once, then
  // taken off the address so a reload does not open it again.
  onMount(() => {
    const target = appSignInFromSearch(location.search);
    if (!target) return;
    history.replaceState(history.state, "", `${location.pathname}${searchWithoutAppSignIn(location.search)}${location.hash}`);
    outsideApps.openSignInLink(target, (serverId) => session.router.navigate(sharingAccessRoute(serverId), { replace: false }));
  });

  let commandPaletteOpen = $state(false);
  let hasMountedShareDialog = $state(false);

  $effect(() => {
    if (sharesStore.dialog) hasMountedShareDialog = true;
  });

  /** The share dialog's module; a failed load is logged, then shown by the `{:catch}` below. */
  function loadShareDialog() {
    return import("@solus/workspace-ui/components/sharing/ShareDialog.svelte").catch((error) => {
      logShareDialog("share_dialog_import_failed", sharesStore.dialog, error instanceof Error ? error.stack ?? error.message : String(error));
      throw error;
    });
  }

  const activeTabId = $derived(session.activeTabId);
  // Keyboard next/prev follows the order WebLayout actually renders: raw tabOrder.
  const visualTabOrder: string[] = $derived(
    session.tabOrder.filter((id) => session.tabs[id]),
  );
  const composerSourceId = $derived(session.focusedSourceId ?? undefined);
  const composerRun = $derived(
    composerSourceId ? session.runFor(composerSourceId) : session.activeSession?.run,
  );
  const composerSession = $derived(
    composerSourceId ? session.sessionFor(composerSourceId) : session.activeSession,
  );
  const isRunning = $derived(composerSession?.status === "running" || composerSession?.status === "connecting");
  const permissionMode = $derived(composerRun?.permissionMode ?? "full-access");
  const composerMetadata = $derived(
    agent.metadata[composerRun?.provider ?? settings.activeAgent] ??
      agent.activeMetadata,
  );

  onMount(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => settings.setSystemTheme(media.matches);
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  });

  // Host listeners belong to the lifetime of this app, not to state that a
  // listener callback or an initial loader happens to read synchronously.
  onMount(() =>
    untrack(() => {
      const unsubSessions = session.sessions.subscribe();
      const unsubSessionViews = sessionSidebarStore.subscribeSessionViews();
      const unsubProjectDirectory = listenForProjectDirectory();
      const unsubAutomations = subscribeAllHosts('automation.changed', (serverId, event) => {
        session.automationsStore.applyChange(serverId, event);
        if (event.kind === 'run-finished' && event.run.status === 'failed') {
          toasts.error(`Automation "${event.automation.name}" failed`, {
            action: {
              label: 'View',
              onAction: () => session.openAutomations(event.automation.id),
            },
          });
        }
      });
      // Review requests and decisions reach the reader on every client.
      const unsubWorkReviews = subscribeWorkReviewChanges(session.worksStore, (workId) => session.openWork(workId));
      // A member's provider seat changes on the host, at a turn's end or in the
      // browser; the settings row and the connect card both read the store.
      const unsubSeats = seatsStore.listen();
      // An agent can need an account or an integration sign-in before any
      // surface that would show its status has been opened, so the request is
      // heard app-wide, not by the card.
      const unsubConnectRequests = connectRequestStore.listen();
      // Who else is on each host, and what they are looking at; the rooms arrive
      // as snapshots and every presence surface reads the one store.
      const unsubPresence = presenceStore.listen();
      // The tunnel comes up after the host has answered the link; the cloud row follows it.
      const unsubUplink = uplinkStore.listen();
      // Browser pages are host state; the pane, a recording's running time,
      // and a recording a limit stopped all follow the host's page events.
      browserStore.onSurfaceRequested = (key, sessionId) => revealBrowserSurface(session, key, sessionId);
      browserStore.onRecordingSaved = (serverId, result) =>
        deliverRecording(session, serverId, result);
      const unsubBrowser = browserStore.subscribe();
      // Devices load on first use; their first event loads them (device-feature.ts).
      const unsubDevices = followDeviceRequests(session);
      return () => {
        unsubSessions();
        unsubSessionViews();
        unsubProjectDirectory();
        unsubAutomations();
        unsubWorkReviews();
        unsubSeats();
        unsubConnectRequests();
        unsubPresence();
        unsubUplink();
        browserStore.onSurfaceRequested = null;
        browserStore.onRecordingSaved = null;
        unsubBrowser();
        unsubDevices();
      };
    }),
  );

  // Tell the host which session or work the focused pane shows, so teammates
  // can see where this person is and jump to them.
  $effect(() => presenceStore.reportWorkspaceFocus(session));
  // And go along with a followed teammate when they move.
  $effect(() => presenceStore.syncFollow(session));

  // The notifications hub reads every source once for the page and the badge (plan 015).
  onMount(() => notificationHubStore.start());

  onMount(() => {
    return notificationsStore.start({
      preferences: () => settings.notifications,
      hostDisplay: (serverId) => {
        const host = serversStore.hostFor(serverId);
        const display: import("@solus/workspace-ui/contexts/notifications/notifications.store.svelte").NotificationHostDisplay = {
          label: host?.label ?? "this host",
          isPrimary: serverConnections.defaultServerId() === serverId,
        };
        if (host && "installationId" in host && host.installationId) {
          display.installationId = host.installationId;
        }
        return display;
      },
      isSessionFocused: (serverId, sessionId) =>
        document.visibilityState === "visible" &&
        document.hasFocus() &&
        session.isSessionVisibleOnHost(serverId, sessionId),
      openRoute: (serialized) => {
        const route = parseRoute(serialized);
        if (route) session.openRoute(route);
      },
    });
  });

  // A notification click arrives as a serialized route — the same vocabulary the
  // address bar, the persisted snapshot, and agent links use.
  onMount(() => {
    const handler = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const route = parseRoute(String(event.detail ?? ""));
      if (!route) return;
      session.openRoute(route);
      requestInputFocus();
    };
    window.addEventListener("solus:open-route", handler);
    return () => window.removeEventListener("solus:open-route", handler);
  });

  onMount(() => initializeRuntime(session, sessionSidebarStore));
  // A page whose server asks for a code: first-run onboarding pairs it in its host step
  // (one-page-onboarding decision 13). After onboarding, the Add host dialog does.
  const pairsInOnboarding = !!servingHostPairAddress && !settings.onboardingCompleted && !skipOnboarding;
  if (pairsInOnboarding) pageHostStore.setAddress(servingHostPairAddress ?? null);
  onMount(() => {
    if (servingHostPairAddress && !pairsInOnboarding) serversStore.openAddServer(servingHostPairAddress, "address");
  });

  // At a Solus Cloud origin, onboarding belongs to the account: it is shown
  // until the account finished or skipped it, on any browser, and again when a
  // "Get started" item reopens it at one stage. Elsewhere it is
  // this device's first run after a browser has a host to set up.
  onMount(() => void cloudOnboardingStore.load());
  const personalSettingsOpen = $derived(isAccountOrigin && (session.settingsTab === "appearance" || session.settingsTab === "agent-profile"));
  const showsOnboarding = $derived(
    !personalSettingsOpen && !skipOnboarding && (isAccountOrigin
      ? cloudOnboardingStore.reopenedAt !== null || (!webState.openedFromLink && cloudOnboardingStore.needsOnboarding)
      : !settings.onboardingCompleted && !serversStore.addServerOpen && (pairsInOnboarding || serversStore.executionServers.some((host) =>
        host.id === serversStore.activeServerId || host.readiness === "ready"))),
  );

  const detectReconnect = createReconnectDetector(serversStore.readinessFor(serversStore.activeServerId).readiness);
  $effect(() => {
    const readiness = serversStore.readinessFor(serversStore.activeServerId).readiness;
    const reconnected = detectReconnect(readiness);
    untrack(() => {
      if (readiness === 'ready') track(reconnected ? 'client_reconnected' : 'client_connected', {});
      if (reconnected) {
        settings.setSystemTheme(window.matchMedia('(prefers-color-scheme: dark)').matches);
        refreshRuntime(session, sessionSidebarStore);
      }
    });
  });

  // ── Keybindings ──────────────────────────────────────────────────────────
  installGlobalDispatcher(keybindings, () => settings.keybindings);

  useKeybinding("global.select-project", () => {
    projectPicker.startOpenProject({ sourceId: composerSourceId });
  });
  useKeybinding("global.open-host-project", () => {
    const pageServerId =
      session.projectPageScope.kind === "project"
        ? session.projectPageScope.checkout?.serverId
        : serversStore.activeServer?.id;
    window.dispatchEvent(
      new CustomEvent("solus:open-directory-picker", {
        detail: session.hasProjectPageOpen
          ? {
              intent: "add-project",
              serverId: pageServerId,
              onProjectAdded: (project: ProjectRef) => {
                session.scopeOpenProjectPage(project);
              },
            }
          : {
              requesterId: composerSourceId,
              serverId:
                session.runFor(composerSourceId ?? "")?.serverId ??
                serversStore.activeServer?.id,
            },
      }),
    );
  });
  useKeybinding("global.new-session", () => {
    session.drafts.openSessionDraft({ freshTask: true, via: "keybinding" });
  });
  useKeybinding("global.new-session-without-task", () => {
    session.drafts.openSessionDraft({ withoutTask: true, via: "keybinding" });
  });
  useKeybinding("global.new-chat", () => openChatDraft(session, "keybinding"));
  useKeybinding("global.new-session-in-task", () => {
    session.drafts.openSessionDraft({ via: "keybinding" });
  }, { enabled: () => !!session.rootTaskIdFor(session.focusedSourceId ?? session.activeTabId) });
  // Starts a new task. The tasks page binds this id too, so this handler
  // stands down while that page is up.
  useKeybinding(
    "global.new-task",
    () => session.composeNewTask("keybinding"),
    {
      enabled: () => !session.router.at("tasks"),
    },
  );
  // The browser binds the same keys to its own history; the binding claims
  // them so a press navigates once, and the router follows the browser.
  useKeybinding("global.history-back", () => void session.router.back());
  useKeybinding("global.history-forward", () => void session.router.forward());
  // In the companion pane the tab keys move between its surfaces.
  useKeybinding("global.next-tab", () => {
    if (session.moveBetweenSurfaces(1)) return;
    const idx = visualTabOrder.indexOf(activeTabId);
    if (idx !== -1)
      session.selectTab(visualTabOrder[(idx + 1) % visualTabOrder.length], "keybinding");
  });
  useKeybinding("global.prev-tab", () => {
    if (session.moveBetweenSurfaces(-1)) return;
    const idx = visualTabOrder.indexOf(activeTabId);
    if (idx !== -1)
      session.selectTab(
        visualTabOrder[
          (idx - 1 + visualTabOrder.length) % visualTabOrder.length
        ],
        "keybinding",
      );
  });
  // Next/previous session walks the sidebar rows in the order they are listed.
  useKeybinding("global.next-session", () => {
    void sessionSidebarStore.selectAdjacentRow(1).then(() => requestInputFocus());
  });
  useKeybinding("global.prev-session", () => {
    void sessionSidebarStore.selectAdjacentRow(-1).then(() => requestInputFocus());
  });
  useKeybinding("global.session-picker", () =>
    void window.dispatchEvent(new CustomEvent("solus:toggle-session-picker")),
  );
  useKeybinding("global.session-picker-j", () =>
    void window.dispatchEvent(new CustomEvent("solus:toggle-session-picker")),
  );
  useKeybinding("global.cycle-perm-mode", () => {
    session.setPermissionMode(nextPermissionMode(permissionMode), composerSourceId, "keybinding");
  });
  useKeybinding("global.close-tab", () => {
    if (session.closeFocusedSurface()) return;
    if (activeTabId) sessionSidebarStore.closeTabs([activeTabId], "keybinding");
  });
  useKeybinding("global.attach-file", handleAttachFile);
  // A pick is composer state (plans/021), so it never waits for the run.
  useKeybinding("global.cycle-agent", () => cycleAgentProvider("keybinding"));
  useKeybinding("global.cycle-model", () => {
    if (isRunning) return;
    // The list to cycle is the *composer's* provider's, not the app-wide active
    // agent's: a draft that switched to Codex must not cycle Claude's models.
    const models = composerMetadata?.models;
    if (!models || models.length === 0) return;
    const currentModel =
      composerRun?.modelConfig.modelId ??
      session.activeSession?.sessionModel ??
      composerMetadata?.defaultModel ??
      models[0].id;
    const idx = models.findIndex((m) => m.id === currentModel);
    session.updateModelConfig({
      modelId: models[((idx === -1 ? 0 : idx) + 1) % models.length].id,
    }, composerSourceId, "keybinding");
  });
  useKeybinding("global.toggle-reasoning", () => {
    const targetTabId = session.router.destination.name === "draft"
      ? undefined
      : session.activeTabId;
    const targetStatus = targetTabId ? session.sessionFor(targetTabId)?.status : undefined;
    if (targetStatus === "running" || targetStatus === "connecting") return;
    window.dispatchEvent(
      new CustomEvent("solus:toggle-session-settings-picker", {
        detail: { tabId: targetTabId },
      }),
    );
  });
  useKeybinding("global.toggle-diff-panel", () =>
    void window.dispatchEvent(new CustomEvent("solus:toggle-diff-panel")),
  );
  useKeybinding("global.toggle-workspace", () => session.toggleFolio("keybinding"));
  useKeybinding("global.toggle-notifications", () => session.toggleNotifications("keybinding"));
  useKeybinding("global.focus-input", () => requestInputFocus());
  useKeybinding("global.toggle-worktree", () =>
    session.toggleWorktreeMode(session.focusedSourceId ?? undefined, "keybinding"),
  );
  useKeybinding("global.switch-worktree", () => {
    if (session.activeSession?.agentSessionId) return;
    window.dispatchEvent(new CustomEvent("solus:toggle-git-dropdown"));
  });
  useKeybinding("global.command-palette", () => {
    commandPaletteOpen = true;
  });

  // The palette's commands (`lib/palette-commands.ts`) load with it. Keep that
  // list to actions that have transport-neutral web behavior.
  useKeybinding("global.check-for-updates", () => void hostUpdatesStore.checkAll());
  // Sharing (docs/plans/multiplayer-sharing.md §4.1): the active session, once it has one.
  const shareTarget = $derived(activeSessionShareTarget(session));
  useKeybinding("global.share", () => { if (shareTarget) sharesStore.open(shareTarget); });
  // The window's organization (organization-scope §2): the palette opens on
  // its list, and choosing one filters what this window shows beside Local.
  let paletteInitialPage = $state<{ id: string; title: string } | null>(null);
  useKeybinding("global.switch-organization", () => {
    paletteInitialPage = { id: "switch-organization", title: "Switch organization" };
    commandPaletteOpen = true;
  }, { enabled: () => serversStore.organizations.length > 0 });
  const paletteDeps = {
    session,
    settings,
    projectPicker,
    composerSourceId: () => composerSourceId,
    shareTarget: () => shareTarget,
  };

  function cycleAgentProvider(via: "click" | "keybinding" | "palette" = "click") {
    const enabledAgents = agent.agents.filter(
      (candidate) => agent.metadata[candidate.id]?.available === true,
    );
    if (enabledAgents.length <= 1) return;

    const currentAgent = composerRun?.provider ?? settings.activeAgent;
    const idx = enabledAgents.findIndex(
      (candidate) => candidate.id === currentAgent,
    );
    const next = enabledAgents[(idx + 1) % enabledAgents.length];
    session.config.switchActiveAgent(next.id, composerSourceId, via);
    requestInputFocus();
  }

  let isDraggingFile = $state(false);
  let dragCounter = 0;

  onMount(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      dragCounter++;
      isDraggingFile = true;
    };
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      dragCounter--;
      if (dragCounter <= 0) {
        dragCounter = 0;
        isDraggingFile = false;
      }
    };
    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      dragCounter = 0;
      isDraggingFile = false;
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      await handleAttachFiles(Array.from(files));
    };
    document.addEventListener("dragenter", onDragEnter);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("dragleave", onDragLeave);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("dragenter", onDragEnter);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("dragleave", onDragLeave);
      document.removeEventListener("drop", onDrop);
    };
  });
</script>

<Tooltip.Provider
  delayDuration={450}
  skipDelayDuration={300}
  disableHoverableContent
>
<div
  bind:this={overlayEl}
  data-solus-ui
  class="click-through-shell"
  style="position:fixed;inset:0;z-index:10010"
></div>

<div class="flex h-full w-full" style="background:var(--solus-container-bg);">
  <WebLayout onAttachFile={handleAttachFile} />
</div>

{#await commandPaletteModules then [paletteModule, commandsModule]}
  {@const CommandPalette = paletteModule.default}
  <CommandPalette bind:open={commandPaletteOpen} bind:initialPage={paletteInitialPage} commands={commandsModule.webPaletteCommands(paletteDeps)} />
{:catch}
  <p role="alert">Could not load the command palette.</p>
{/await}
{#if hasMountedShareDialog}
  {#await loadShareDialog() then module}
    {@const ShareDialog = module.default}
    <svelte:boundary onerror={(error) => logShareDialog("share_dialog_render_failed", sharesStore.dialog, error instanceof Error ? error.stack ?? error.message : String(error))}>
      <ShareDialog />
    </svelte:boundary>
  {:catch}
    {#if sharesStore.dialog}
      <p role="alert">Could not load the share dialog.</p>
    {/if}
  {/await}
{/if}

{#if projectPicker.directoryPickerApi}
  {@const directoryPickerApi = projectPicker.directoryPickerApi}
  <LazyDialog
    open={projectPicker.directoryPickerOpen}
    load={() => import("@solus/workspace-ui/components/pickers/DirectoryPicker.svelte")}
    placeholder="Filter folders"
    centered
    class="h-[clamp(28rem,65vh,43rem)] max-h-none w-[clamp(42rem,72vw,64rem)]"
    onclose={projectPicker.handleDirectoryPickerClose}
  >
    {#snippet children(DirectoryPicker)}
      <DirectoryPicker
        bind:open={projectPicker.directoryPickerOpen}
        onClose={projectPicker.handleDirectoryPickerClose}
        onSelect={projectPicker.handleDirectorySelected}
        initialPath={projectPicker.directoryPickerInitialPath}
        title={projectPicker.directoryPickerTitle}
        actionLabel={projectPicker.directoryPickerAction}
        api={directoryPickerApi}
        hostLabel={projectPicker.directoryPickerHostLabel}
        serverId={projectPicker.directoryPickerServerId}
      />
    {/snippet}
  </LazyDialog>
{/if}

<LazyDialog
  open={serversStore.addServerOpen}
  load={() => import("@solus/workspace-ui/components/servers/AddServerModal.svelte")}
  title="Add host"
  class="w-[44rem]"
  onclose={() => serversStore.closeAddServer()}
>
  {#snippet children(AddServerModal)}
    <AddServerModal />
  {/snippet}
</LazyDialog>

<LazyDialog
  open={webState.serverSetupOpen}
  load={() => import("./components/ServerSetupSurface.svelte")}
  title="Hosts"
  class="w-[26rem]"
  onclose={() => webState.closeServerSetup()}
>
  {#snippet children(ServerSetupSurface)}
    <ServerSetupSurface />
  {/snippet}
</LazyDialog>

<!-- First run only. Mounted over everything, and never lazily pre-warmed: a
     client that has already been through it must not pay for the chunk. -->
{#if !personalSettingsOpen && !skipOnboarding && !webState.openedFromLink && cloudOnboardingStore.isAwaitingAccount}
  <!-- At a cloud origin, until the account says whether onboarding is due: the
       loading screen, not the workspace, so the draft composer never flashes
       before onboarding. A share link shows its resource, not the composer, and
       is not covered. -->
  <LoadingCover />
{:else if showsOnboarding}
  {#await import("@solus/workspace-ui/components/onboarding/OnboardingSurface.svelte")}
    <!-- The loading screen from the first frame, in the splash's cycle: the
         workspace is not visible while the lazy chunk arrives, and the intro
         goes on from the same mark. -->
    <LoadingCover />
  {:then onboardingModule}
    {@const OnboardingSurface = onboardingModule.default}
    <OnboardingSurface />
  {/await}
{/if}

<LazyDialog
  open={openProjectStore.isOpen}
  load={() => import("@solus/workspace-ui/components/servers/OpenProjectDialog.svelte")}
  title="Open project"
  class="w-[42rem]"
  onclose={() => openProjectStore.close()}
>
  {#snippet children(OpenProjectDialog)}
    <OpenProjectDialog
      onOpenProject={(path) =>
        void projectPicker.openProjectAtPath(path, openProjectStore.source)}
      onBrowse={projectPicker.browseForOpenProject}
      onBackgroundCloneFailure={(failure) => toasts.error(failure.title)}
      localIdentity={localGitIdentity}
    />
  {/snippet}
</LazyDialog>

<!-- Warmed after first paint: a drop on the host map opens it at once, with no skeleton first. -->
<LazyDialog
  warm
  open={hostOnboardingStore.isOpen}
  load={() => afterPaint().then(() => import("@solus/workspace-ui/components/servers/HostOnboarding.svelte"))}
  title="Set up host"
  centered
  class="min-h-[26rem] w-[58.75rem]"
  onclose={() => hostOnboardingStore.close()}
>
  {#snippet children(HostOnboarding)}
    <HostOnboarding />
  {/snippet}
</LazyDialog>

<SessionLinkPrompts />
<OutsideAppsCopyFallbackHost />
<BackgroundSessionAnnouncer />

{#if isDraggingFile}
  <div data-solus-ui class="drop-overlay">
    <div class="drop-overlay-content">
      <DownloadSimpleIcon size={20} />
      <span>Drop files to attach</span>
    </div>
  </div>
{/if}
</Tooltip.Provider>

<style>

  .drop-overlay {
    position: fixed;
    inset: 0;
    z-index: 99;
    display: flex;
    align-items: center;
    justify-content: center;
    background: color-mix(in oklab, var(--color-zinc-900) 40%, transparent);
    backdrop-filter: blur(0.125rem);
    pointer-events: none;
  }

  .drop-overlay-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.625rem;
    padding: 1.5rem 2.5rem;
    border-radius: 1rem;
    border: 0.0938rem dashed var(--color-zinc-600);
    color: var(--color-zinc-400);
    font-size: var(--text-sm);
    font-weight: 500;
  }

  :global(.light) .drop-overlay {
    background: color-mix(in oklab, var(--color-zinc-100) 40%, transparent);
  }

  :global(.light) .drop-overlay-content {
    border-color: var(--color-zinc-400);
    color: var(--color-zinc-500);
  }
</style>
