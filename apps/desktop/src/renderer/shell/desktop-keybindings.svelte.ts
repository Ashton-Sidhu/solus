import { activeSessionShareTarget, sharesStore } from "@solus/workspace-ui/contexts";
import { checkAllUpdates } from "@solus/workspace-ui/contexts/updates/check-all-updates";
import type { ProjectRef } from "@solus/workspace-ui/contexts/projects/project-catalog";

import { hosts, serversStore } from "@solus/workspace-ui/contexts";
import { fleetPaletteCommands } from "@solus/workspace-ui/components/fleet/fleet-commands";
import { sharingAccessRoute } from "@solus/workspace-ui/components/connections/lib/sharing-access";
import { updatesStore } from "@solus/workspace-ui/contexts/updates/updates.store.svelte";

import { toasts } from "@solus/workspace-ui/lib/toasts";

import { desktopCaptureSupport } from "@solus/client-core/desktop-capture";

import { localApi } from "@solus/client-core/local-api";

import { useKeybinding } from "@solus/workspace-ui/lib/keybindings/use-keybinding.svelte";
import { guestShortcutEvent, guestShortcuts } from "@solus/workspace-ui/lib/keybindings/guest-shortcuts";
import { isMac } from "@solus/workspace-ui/lib/keybindings/match";

import { requestInputFocus } from "@solus/workspace-ui/lib/inputFocus";
import { openChatDraft } from "@solus/workspace-ui/contexts/workspace/new-chat";

import {
  branchKeyFor,
  buildTabSections,
} from "@solus/workspace-ui/lib/sessionUtils";

import type { createAppCore } from "@solus/workspace-ui/contexts/app/app-core";
type DesktopAppCore = ReturnType<typeof createAppCore>;
import type { DesktopDialogs } from "./desktop-dialogs.svelte";
import { runHost } from "@solus/workspace-ui/contexts/workspace/run-location";
import { openWorkspaceTerminal, workspaceOpenState } from "@solus/workspace-ui/lib/workspace-open";
interface DesktopKeyboardActions {
  startOpenProject(options?: { sourceId?: string }): void;
  openCommandPalette(initialPage?: { id: string; title: string }): void;
  handleScreenshot(tabId?: string): Promise<void>;
  handleAttachFile(tabId?: string): Promise<void>;
}

export function installDesktopKeybindings(
  core: DesktopAppCore,
  ui: DesktopDialogs,
  actions: DesktopKeyboardActions,
) {
  const {
    settings,
    planStore,
    sessionEnvironmentStore,
    session,
    sessionSidebarStore,
    keybindings,
  } = core;
  const {
    startOpenProject,
    handleScreenshot,
    handleAttachFile,
  } = actions;
  const captureSupport = desktopCaptureSupport(localApi.getPlatform());
  const activeTabId = $derived(session.activeTabId);
  const keyboardTabId = $derived(session.focusedChatTabId ?? activeTabId);
  const desktopHandlersAvailable = $derived(
    (hosts.device?.hasDesktopHandlers ?? false),
  );
  const visibleTabOrder = $derived(
    session.tabOrder.filter((id) => session.tabs[id]),
  );
  $effect(() => {
    window.solusNative?.setGuestShortcuts(guestShortcuts(settings.keybindings, isMac));
  });
  $effect(() =>
    window.solusNative?.onGuestShortcut((shortcut) =>
      keybindings.dispatch(guestShortcutEvent(shortcut)),
    ),
  );
  useKeybinding("global.open-host-project", () => {
    const pageServerId =
      session.projectPageScope.kind === "project"
        ? session.projectPageScope.checkout?.serverId
        : serversStore.activeServerId ?? undefined;
    if (session.hasProjectPageOpen) {
      window.dispatchEvent(
        new CustomEvent("solus:open-directory-picker", {
          detail: {
            intent: "add-project",
            serverId: pageServerId,
            onProjectAdded: (project: ProjectRef) => {
              session.scopeOpenProjectPage(project);
            },
          },
        }),
      );
      return;
    }
    window.dispatchEvent(
      new CustomEvent("solus:open-directory-picker", {
        detail: {
          requesterId: session.focusedSourceId ?? undefined,
          serverId:
            runHost(session.runFor(session.focusedSourceId ?? "")) ??
            serversStore.activeServerId ??
            undefined,
        },
      }),
    );
  });
  useKeybinding("global.select-project", () => {
    startOpenProject({ sourceId: session.focusedSourceId ?? undefined });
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
  useKeybinding(
    "global.new-task",
    () => session.composeNewTask("keybinding"),
    {
      enabled: () => !session.router.at("tasks"),
    },
  );

  function visualTabOrder(tabIds: string[]): string[] {
    return buildTabSections(
      tabIds,
      session.config.tabGroupMode,
      (id) => session.resolveTab(id),
      planStore.plans,
    ).flatMap((s) => s.tabIds);
  }

  function visualBranchTabOrder(): string[] {
    const visualOrder = visualTabOrder(visibleTabOrder);
    const fallbackByBranch = new Map<string, string>();
    const targetByBranch = new Map<string, string>();
    for (const tabId of visualOrder) {
      const key = branchKeyFor(session.sessionFor(tabId));
      if (!fallbackByBranch.has(key)) fallbackByBranch.set(key, tabId);
      const target = session.lastActiveTabForBranch(key);
      if (target && visualOrder.includes(target)) {
        targetByBranch.set(key, target);
      }
    }
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const tabId of visualOrder) {
      const key = branchKeyFor(session.sessionFor(tabId));
      const target = targetByBranch.get(key) ?? fallbackByBranch.get(key);
      if (!target || tabId !== target || seen.has(key)) continue;
      seen.add(key);
      ordered.push(tabId);
    }
    return ordered;
  }

  function navigateTab(delta: 1 | -1) {
    const order = visualBranchTabOrder();
    const activeKey = branchKeyFor(session.sessionFor(activeTabId));
    const idx = order.findIndex(
      (id) => branchKeyFor(session.sessionFor(id)) === activeKey,
    );
    if (idx === -1) return;
    const nextId = order[(idx + delta + order.length) % order.length];
    const target =
      session.lastActiveTabForBranch(
        branchKeyFor(session.sessionFor(nextId)),
      ) ?? nextId;
    session.selectTab(target, "keybinding");
    requestInputFocus();
  }

  useKeybinding("global.next-tab", () => session.moveBetweenSurfaces(1) || navigateTab(1));
  useKeybinding("global.prev-tab", () => session.moveBetweenSurfaces(-1) || navigateTab(-1));
  useKeybinding("global.next-session", () => {
    void sessionSidebarStore.selectAdjacentRow(1).then(() => requestInputFocus());
  });
  useKeybinding("global.prev-session", () => {
    void sessionSidebarStore.selectAdjacentRow(-1).then(() => requestInputFocus());
  });
  useKeybinding("global.screenshot", () => handleScreenshot(keyboardTabId), {
    enabled: () => desktopHandlersAvailable && captureSupport.screenshot,
  });
  useKeybinding(
    "global.session-picker",
    () =>
      void window.dispatchEvent(new CustomEvent("solus:toggle-session-picker")),
  );
  useKeybinding(
    "global.session-picker-j",
    () =>
      void window.dispatchEvent(new CustomEvent("solus:toggle-session-picker")),
  );
  useKeybinding("global.task-picker", () => {
    session.ui.unifiedPickerOpen = !session.ui.unifiedPickerOpen;
  });
  useKeybinding("global.close-tab", () => {
    if (session.closeFocusedSurface()) return;
    if (activeTabId) core.sessionSidebarStore.closeTabs([activeTabId], "keybinding");
  });
  useKeybinding("global.toggle-session-window", () => session.toggleSessionWindow(keyboardTabId), {
    enabled: () => session.sessionWindows.isSupported && !!session.focusedChatTabId,
  });
  useKeybinding("global.group-tabs", () => {
    session.config.toggleTabGroupMode();
  });
  useKeybinding("global.attach-file", () => handleAttachFile());
  useKeybinding("global.toggle-reasoning", () => {
    const isComposingDraft = session.router.destination.name === "draft";
    const targetTabId = isComposingDraft ? undefined : keyboardTabId;
    const targetStatus = targetTabId
      ? session.sessionFor(targetTabId)?.status
      : undefined;
    if (targetStatus === "running" || targetStatus === "connecting") return;
    window.dispatchEvent(
      new CustomEvent("solus:toggle-session-settings-picker", {
        detail: { tabId: targetTabId },
      }),
    );
  });
  useKeybinding(
    "global.toggle-diff-panel",
    () =>
      void window.dispatchEvent(
        new CustomEvent("solus:toggle-diff-panel", {
          detail: { tabId: keyboardTabId },
        }),
      ),
    {
      enabled: () => true,
    },
  );
  useKeybinding("global.toggle-workspace", () =>
    session.toggleFolio("keybinding"),
  );
  useKeybinding("global.toggle-projects", () => session.toggleProjects("keybinding"));
  useKeybinding("global.toggle-automations", () =>
    session.toggleAutomations("keybinding"),
  );
  useKeybinding("global.toggle-tasks", () => session.toggleTasks("keybinding"));
  useKeybinding("global.toggle-notifications", () => session.toggleNotifications("keybinding"));
  useKeybinding("global.share", () => {
    const target = activeSessionShareTarget(session);
    if (target) sharesStore.open(target);
  });
  useKeybinding("global.toggle-insights", () =>
    session.toggleInsights("keybinding"),
  );
  useKeybinding("global.settings", () =>
    session.showSettings("general", "keybinding"),
  );
  useKeybinding("global.focus-input", () => requestInputFocus());
  useKeybinding("global.history-back", () => void session.router.back());
  useKeybinding("global.history-forward", () => void session.router.forward());
  useKeybinding("global.toggle-worktree", () =>
    session.toggleWorktreeMode(
      session.focusedSourceId ?? undefined,
      "keybinding",
    ),
  );
  useKeybinding("global.switch-worktree", () => {
    const hasAgent = !!session.sessionFor(activeTabId)?.agentSessionId;
    if (hasAgent) return;
    window.dispatchEvent(new CustomEvent("solus:toggle-git-dropdown"));
  });
  useKeybinding(
    "global.git-open-terminal",
    () => {
      const serverId = runHost(session.activeSession?.run);
      if (!serverId) return;
      const cwd = session.ctx.session.gitContext?.worktreePath || session.ctx.session.workingDirectory || "~";
      void openWorkspaceTerminal({
        serverId,
        cwd,
        sessionId: session.ctx.session.sessionId,
        fallbackTerminalId: settings.fallbackTerminal,
      });
    },
    {
      enabled: () => {
        const state = workspaceOpenState(runHost(session.activeSession?.run), { readTools: false });
        return state.canOpenTerminal || state.canCopySshCommand;
      },
    },
  );
  const zoomAvailable = localApi.setZoomFactor !== undefined;
  const showZoomToast = () => {
    toasts.info(`Zoom ${Math.round(settings.zoomFactor * 100)}%`, {
      id: "ui-zoom",
    });
  };
  useKeybinding(
    "global.zoom-in",
    () => {
      settings.zoomIn();
      showZoomToast();
    },
    { enabled: () => zoomAvailable },
  );
  useKeybinding(
    "global.zoom-out",
    () => {
      settings.zoomOut();
      showZoomToast();
    },
    { enabled: () => zoomAvailable },
  );
  useKeybinding(
    "global.zoom-reset",
    () => {
      settings.resetZoom();
      showZoomToast();
    },
    { enabled: () => zoomAvailable },
  );
  useKeybinding(
    "global.command-palette",
    () => actions.openCommandPalette(),
    {
      enabled: () => true,
    },
  );
  const canSearchProject = $derived(
    !!sessionEnvironmentStore.environmentFor(
        session.sessionFor(keyboardTabId)?.run,
      ).cwd,
  );
  useKeybinding(
    "global.project-search",
    () => {
      ui.projectSearchOpen = true;
    },
    {
      enabled: () => canSearchProject,
    },
  );
  useKeybinding(
    "global.go-to-file",
    () => {
      ui.goToFileOpen = true;
    },
    {
      enabled: () => canSearchProject,
    },
  );


  const paletteAvailable = true;
  const hasGitContext = $derived(
    !!sessionEnvironmentStore.environmentFor(session.activeSession?.run).checkout,
  );

  useKeybinding(
    "global.switch-branch",
    () => {
      window.dispatchEvent(
        new CustomEvent("solus:toggle-git-dropdown", {
          detail: { view: "branches" },
        }),
      );
    },
    { enabled: () => hasGitContext },
  );
  useKeybinding(
    "global.new-session-worktree",
    () => void session.opening.createWorktreeTab(),
    {
      enabled: () => hasGitContext,
    },
  );
  useKeybinding(
    "global.new-session-in",
    () => actions.openCommandPalette({ id: "new-session-in", title: "New session in" }),
    { enabled: () => paletteAvailable && hasGitContext },
  );
  useKeybinding(
    "global.working-tree-diff",
    () => {
      window.dispatchEvent(
        new CustomEvent("solus:toggle-diff-panel", {
          detail: { scope: { kind: "working-tree" }, switchScope: true },
        }),
      );
    },
    { enabled: () => true },
  );
  useKeybinding("global.open-prs", () => session.openPrs(null, "keybinding"));
  useKeybinding(
    "global.review-pr",
    () => {
      window.dispatchEvent(
        new CustomEvent("solus:review-pr", {
          detail: { tabId: keyboardTabId },
        }),
      );
    },
    { enabled: () => paletteAvailable && hasGitContext },
  );
  useKeybinding(
    "global.open-plan",
    () => actions.openCommandPalette({ id: "open-plan", title: "Open plan" }),
    {
      enabled: () => paletteAvailable,
    },
  );
  useKeybinding(
    "global.open-document",
    () => actions.openCommandPalette({ id: "open-work", title: "Open document" }),
    {
      enabled: () => paletteAvailable,
    },
  );
  useKeybinding(
    "global.open-automation",
    () => actions.openCommandPalette({ id: "open-automation", title: "Open automation" }),
    { enabled: () => paletteAvailable },
  );
  useKeybinding(
    "global.open-task",
    () => actions.openCommandPalette({ id: "go-to-task", title: "Open issue" }),
    { enabled: () => paletteAvailable },
  );
  useKeybinding("global.permission-menu", () => {
    window.dispatchEvent(
      new CustomEvent("solus:toggle-permission-menu", {
        detail: { tabId: keyboardTabId },
      }),
    );
  });
  const [addMachine, findHosts] = fleetPaletteCommands(() => session.showSettings("api-access", "keybinding"), (serverId) => session.router.navigate(sharingAccessRoute(serverId), { replace: false }));
  useKeybinding("global.add-server", () => addMachine?.run?.());
  useKeybinding(
    "global.switch-organization",
    () => actions.openCommandPalette({ id: "switch-organization", title: "Switch organization" }),
    {
      enabled: () => paletteAvailable && serversStore.organizations.length > 0,
    },
  );
  useKeybinding("global.find-hosts", () => findHosts?.run?.());
  useKeybinding("global.check-for-updates", () => void checkAllUpdates(), {
    enabled: () => updatesStore.isAvailable,
  });
  useKeybinding("global.restart-to-update", () => updatesStore.restart(), {
    enabled: () => updatesStore.isReady,
  });
}
