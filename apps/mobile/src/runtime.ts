import { configureComposerImages } from "./lib/composerImageFit";
import { flushComposerDrafts, followComposerDraftScope } from "./features/threads/composer-drafts";
import { AppState } from "react-native";
import { useSyncExternalStore } from "react";
import type { PresumedHost } from "@solus-mobile/features/threads/thread-directory";
import { readsSessionShell } from "@solus-mobile/features/threads/session-shell";
import { SolusApp } from "@solus-mobile/app/solus-app";
import { holdLaunchSplashForHomeRows } from "./features/home/home-launch-splash";
import { keepStartTrace, markStart, START_TRACE_KEY } from "@solus-mobile/lib/start-trace";
import { expoPlatform, watchAppLifecycle } from "@solus-mobile/platform/expo";
import { NearbyDiscovery } from "./features/connection/discovery";
import { installAgentActivity } from "./features/live-activity/install-agent-activity";
import { installSolusAgentAlerts } from "./features/agent-awareness/solusAgentAlerts";
import { createConversationTransport } from "./features/connection/transport";
import { isListScrolling, waitUntilScrollIdle } from "./lib/list-scroll-activity";
import { clientDatabase } from "@solus-mobile/lib/storage/expo-client-database";
import { sessionShellCache } from "@solus-mobile/features/sessions/session-shell-cache";
import { projectFaviconDatabaseCache } from "./lib/projectFaviconDatabaseCache";

export const solus = new SolusApp({
  ...expoPlatform,
  createTransport: createConversationTransport,
  sessionShellStore: sessionShellCache(clientDatabase),
  waitForSessionShellWrite: () => isListScrolling() ? waitUntilScrollIdle() : undefined,
});
configureComposerImages(solus.devicePreferences);
export const nearby = new NearbyDiscovery(solus, expoPlatform.storage);
let loaded = false;
let shellCachesRead = false;
const shellCacheRestores = new Map<string, Promise<void> | null>();
export function useSolusShellCachesRead(hostId?: string) {
  return useSyncExternalStore(subscribe, () =>
    hostId === undefined
      ? shellCachesRead
      : loadError !== null || shellCacheRestores.get(hostId) === null,
  );
}
let loadError: string | null = null;
const HOST_NEEDS_UPDATE = "Update Solus on this host to see its sessions.";
const listeners = new Set<() => void>();
function changed() {
  for (const listener of [...listeners]) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function startSolus(onSettled: (error: string | null) => void) {
  let active = true;
  let localReady = false;
  let stopAgentAwareness: (() => void) | undefined;
  let scope = "";
  const hosts = new Map<string, () => void>();
  let restoredRowsHeld = false;
  function restoreShellCache(hostId: string, presumed?: PresumedHost) {
    if (shellCacheRestores.has(hostId)) return;
    void solus.sessionCache.forHost(hostId).readKeys();
    const finishRestore = () => {
      markStart(`restore_done:${solus.threads.threads().length}`);
      if (!restoredRowsHeld && solus.threads.threads().length > 0) {
        restoredRowsHeld = true;
        holdLaunchSplashForHomeRows();
      }
      shellCachesRead = [...shellCacheRestores.values()].every(read => read === null);
      changed();
    };
    if (solus.threads.restoreSync(hostId, presumed)) {
      shellCacheRestores.set(hostId, null);
      finishRestore();
      return;
    }
    const pending = solus.threads.restore(hostId, presumed);
    shellCacheRestores.set(hostId, pending);
    void pending.finally(() => {
      if (!active || shellCacheRestores.get(hostId) !== pending) return;
      shellCacheRestores.set(hostId, null);
      finishRestore();
    });
  }
  keepStartTrace((value) => expoPlatform.storage.setItem(START_TRACE_KEY, value));
  const presumedHosts = solus.presumeLastSessionList();
  markStart(`presumed_hosts:${presumedHosts.length}`);
  let presumedScope: string | null = presumedHosts.length ? solus.sessionCache.scope() : null;
  for (const host of presumedHosts) restoreShellCache(host.id, host);
  function refresh() {
    if (loaded) {
      void nearby.scan();
      void solus.registry.refreshList();
      if (solus.account.isSignedIn) void solus.registry.refreshDirectory();
    }
    for (const host of solus.registry.hosts()) {
      if (solus.threads.stateOf(host.id).kind === "error") void solus.threads.load(host.id);
    }
  }
  function reconcile() {
    if (!active || !localReady) return;
    const nextScope = solus.sessionCache.scope();
    solus.confirmLastSessionList();
    if (scope !== nextScope) {
      followComposerDraftScope();
      hosts.forEach(stop => stop());
      hosts.clear();
      if (nextScope !== presumedScope) shellCacheRestores.clear();
      presumedScope = null;
      scope = nextScope;
    }
    const saved = solus.registry.hosts();
    for (const [id, stop] of hosts) {
      if (!saved.some((host) => host.id === id)) {
        stop();
        hosts.delete(id);
      }
    }
    for (const id of shellCacheRestores.keys()) {
      if (!saved.some(host => host.id === id) && !solus.threads.presumes(id)) shellCacheRestores.delete(id);
    }
    for (const host of saved) {
      restoreShellCache(host.id);
      if (hosts.has(host.id)) continue;
      const connection = solus.connections.connection(host.id);
      if (!connection) continue;
      let generation: number | undefined;
      let disposed = false;
      let followsShell: boolean | undefined;
      const startList = (hasShell: boolean) => {
        nearby.onHostReady();
        if (followsShell === hasShell) return;
        followsShell = hasShell;
        if (hasShell) solus.shells.follow(host.id, solus.connections.nameOf(host.id) ?? host.label);
        else solus.shells.stop(host.id);
        if (!hasShell) solus.threads.shellFailed(host.id, HOST_NEEDS_UPDATE);
      };
      const ready = () => {
        const state = solus.connections.state(host.id);
        if (followsShell) solus.shells.sync(host.id);
        if (state?.readiness === "ready" && state.sessionGeneration !== generation) {
          generation = state.sessionGeneration;
          markStart("host_ready");
          const decided = generation;
          const hasShell = solus.shells.snapshotOf(host.id) !== null
            ? true
            : readsSessionShell(connection.facts);
          if (!(hasShell instanceof Promise)) startList(hasShell);
          else void hasShell.then((read) => { if (!disposed && generation === decided) startList(read); });
        }
      };
      const stopReady = solus.connections.changes.subscribe(ready);
      hosts.set(host.id, () => {
        disposed = true;
        if (followsShell) solus.shells.stop(host.id);
        solus.historyPrefetch.warmer.cancel(host.id);
        stopReady();
      });
      ready();
    }
    shellCachesRead = [...shellCacheRestores.values()].every(read => read === null);
    changed();
  }
  const memoryWarning = AppState.addEventListener("memoryWarning", () => solus.releaseRecentConversations());
  const preferenceFlush = AppState.addEventListener("change", (state) => {
    if (state !== "active") {
      solus.devicePreferences.flush();
      flushComposerDrafts();
      void clientDatabase.flush();
    }
  });
  const stops = [
    () => memoryWarning.remove(),
    () => preferenceFlush.remove(),
    solus.registry.onHostRemoved((hostId) => void projectFaviconDatabaseCache.clearEnvironment(hostId)),
    solus.registry.changes.subscribe(reconcile),
    solus.account.changes.subscribe(reconcile),
    solus.projects.watch(),
    watchAppLifecycle(solus.connections, refresh),
  ];
  void solus.load(() => {
    if (!active) return;
    markStart("account_read");
    localReady = true;
    reconcile();
    const stopActivity = installAgentActivity(solus);
    const stopAlerts = installSolusAgentAlerts(solus);
    stopAgentAwareness = () => {
      stopActivity();
      stopAlerts();
    };
  }).then(
    () => {
      if (active) {
        loaded = true;
        void nearby.scan();
        reconcile();
        onSettled(null);
      }
    },
    (error: Error) => {
      if (active) {
        shellCachesRead = true;
        loadError = error.message;
        changed();
        onSettled(error.message);
      }
    },
  );
  return () => {
    active = false;
    stopAgentAwareness?.();
    stops.forEach((stop) => stop());
    hosts.forEach((stop) => stop());
    shellCacheRestores.clear();
  };
}
