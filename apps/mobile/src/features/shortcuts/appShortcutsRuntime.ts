import * as QuickActions from "expo-quick-actions";
import { Platform } from "react-native";
import type { NavigationState } from "@react-navigation/native";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import {
  recentSessionShortcutsPreference,
  type RecentSessionShortcut,
} from "@solus-mobile/features/preferences/device-preference-fields";

import { solus } from "../../runtime";
import {
  activeSessionRef as activeSessionOf,
  buildShortcutActions,
  shortcutHref,
  withRecentSessionShortcut,
} from "./appShortcuts";

export interface RecentSessionShortcutsDependencies {
  readonly load: () => Promise<ReadonlyArray<RecentSessionShortcut>>;
  readonly save: (recents: ReadonlyArray<RecentSessionShortcut>) => Promise<void>;
  readonly publish: (recents: ReadonlyArray<RecentSessionShortcut>) => Promise<void>;
}

export function createRecentSessionShortcuts(dependencies: RecentSessionShortcutsDependencies) {
  let recents: ReadonlyArray<RecentSessionShortcut> | null = null;
  let persistable = false;
  let active: RecentSessionShortcut | null = null;
  let savedHostIds: ReadonlySet<string> | null = null;
  let saveQueue: Promise<unknown> = Promise.resolve();

  const commit = (next: ReadonlyArray<RecentSessionShortcut>) => {
    recents = next;
    if (persistable) {
      saveQueue = saveQueue.then(
        () =>
          dependencies.save(next).catch((error: unknown) => {
            console.warn("[app-shortcuts] failed to persist recent threads", error);
          }),
        () => undefined,
      );
    }
    publish(next);
  };

  const publish = (list: ReadonlyArray<RecentSessionShortcut>) => {
    void dependencies.publish(list).catch((error: unknown) => {
      console.warn("[app-shortcuts] failed to update launcher shortcuts", error);
    });
  };

  const isSaved = (thread: RecentSessionShortcut) =>
    savedHostIds?.has(thread.hostId) ?? true;

  const withActive = (list: ReadonlyArray<RecentSessionShortcut>) => {
    if (active === null || !isSaved(active)) return list;
    const next = withRecentSessionShortcut(list, active);
    if (next !== list) persistable = true;
    return next;
  };

  const loaded = dependencies.load().then(
    (threads) => {
      persistable = true;
      commit(withActive(threads.filter(isSaved)));
    },
    (error: unknown) => {
      console.warn("[app-shortcuts] failed to load recent threads", error);
      commit(withActive([]));
    },
  );

  return {
    loaded,
    saved: () => saveQueue,
    recordActiveThread(next: RecentSessionShortcut | null): void {
      active = next;
      if (recents === null || next === null) return;
      const updated = withActive(recents);
      if (updated !== recents) commit(updated);
    },
    retainHosts(next: ReadonlySet<string>): void {
      savedHostIds = next;
      if (recents === null) return;
      const kept = recents.filter(isSaved);
      if (kept.length !== recents.length) commit(kept);
    },
    republish(): void {
      if (recents !== null) publish(recents);
    },
  };
}

let installedRecents: ReturnType<typeof createRecentSessionShortcuts> | null = null;

export function republishAppShortcuts(): void {
  installedRecents?.republish();
}

let activeSessionRef: { readonly hostId: string; readonly sessionId: string } | null = null;
let followActiveSession: (() => void) | null = null;

export function recordAppShortcutNavigationState(state: NavigationState): void {
  if (Platform.OS !== "android") return;
  const next = activeSessionOf(state);
  if (
    next?.hostId === activeSessionRef?.hostId &&
    next?.sessionId === activeSessionRef?.sessionId
  ) {
    return;
  }
  activeSessionRef = next;
  followActiveSession?.();
}

function activeSessionShortcut(): RecentSessionShortcut | null {
  if (activeSessionRef === null) return null;
  const { hostId, sessionId } = activeSessionRef;
  const title = solus.sessionList.row(threadKey(hostId, sessionId))?.title ?? "";
  return { hostId, sessionId, title };
}

function isSameShortcut(
  left: RecentSessionShortcut | null,
  right: RecentSessionShortcut | null,
): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.hostId === right.hostId &&
      left.sessionId === right.sessionId &&
      left.title === right.title)
  );
}

export function installAppShortcuts(navigate: (href: string) => void): () => void {
  const initialHref = QuickActions.initial ? shortcutHref(QuickActions.initial) : null;
  if (initialHref !== null) navigate(initialHref);
  const subscription = QuickActions.addListener((action) => {
    const href = shortcutHref(action);
    if (href !== null) navigate(href);
  });
  if (Platform.OS !== "android") return () => subscription.remove();

  let disposed = false;
  let unsubscribeRow: (() => void) | undefined;
  let unsubscribeHosts: (() => void) | undefined;
  let recents: ReturnType<typeof createRecentSessionShortcuts> | null = null;
  let frame: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const startRecents = () => {
    if (disposed) return;
    recents = createRecentSessionShortcuts({
      load: async () => solus.devicePreferences.get(recentSessionShortcutsPreference) ?? [],
      save: async (list) => solus.devicePreferences.set(recentSessionShortcutsPreference, list),
      publish: (list) => QuickActions.setItems(buildShortcutActions(list)),
    });
    installedRecents = recents;
    let shown: RecentSessionShortcut | null = null;
    const recordActive = () => {
      const next = activeSessionShortcut();
      if (isSameShortcut(next, shown)) return;
      shown = next;
      recents?.recordActiveThread(next);
    };
    followActiveSession = () => {
      unsubscribeRow?.();
      unsubscribeRow =
        activeSessionRef === null
          ? undefined
          : solus.sessionList.rowChanges.subscribe(
              threadKey(activeSessionRef.hostId, activeSessionRef.sessionId),
              recordActive,
            );
      recordActive();
    };
    followActiveSession();
    const retainKnownHosts = () => {
      if (solus.registry.listState() !== "ready" || solus.registry.directoryState() !== "ready") {
        return;
      }
      recents?.retainHosts(new Set(solus.registry.hosts().map((host) => host.id)));
    };
    unsubscribeHosts = solus.registry.changes.subscribe(retainKnownHosts);
    retainKnownHosts();
  };
  if ("requestAnimationFrame" in globalThis) {
    frame = requestAnimationFrame(() => {
      frame = undefined;
      timer = setTimeout(startRecents, 0);
    });
  } else {
    timer = setTimeout(startRecents, 0);
  }
  return () => {
    disposed = true;
    if (frame !== undefined && "cancelAnimationFrame" in globalThis) cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
    if (installedRecents === recents) installedRecents = null;
    followActiveSession = null;
    subscription.remove();
    unsubscribeRow?.();
    unsubscribeHosts?.();
  };
}
