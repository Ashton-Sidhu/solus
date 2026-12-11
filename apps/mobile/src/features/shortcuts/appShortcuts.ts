import type { Action } from "expo-quick-actions";
import { msg } from "gt-react-native";
import type { NavigationState } from "@react-navigation/native";
import type { RecentSessionShortcut } from "@solus-mobile/features/preferences/device-preference-fields";

import { m } from "../../i18n/messages";

const MAX_RECENT_THREAD_SHORTCUTS = 3;

const NEW_TASK_SHORTCUT_ID = "new-task";
const NEW_TASK_SHORTCUT_HREF = "/new";

const SHORTCUT_ICON = "shortcut_icon";

const THREAD_SHORTCUT_HREF_PATTERN = /^\/threads\/[^/?#]+\/[^/?#]+$/;

function threadShortcutHref(thread: RecentSessionShortcut): string {
  return `/threads/${encodeURIComponent(thread.hostId)}/${encodeURIComponent(thread.sessionId)}`;
}

function firstRouteParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }

  return value ?? null;
}

export function activeSessionRef(
  state: NavigationState,
): { readonly hostId: string; readonly sessionId: string } | null {
  const route = state.routes[state.index];
  if (route?.name !== "Thread") {
    return null;
  }

  try {
    const params = route.params as
      | {
          readonly environmentId?: string | string[];
          readonly threadId?: string | string[];
        }
      | undefined;
    const environmentId = firstRouteParam(params?.environmentId)?.trim();
    const threadId = firstRouteParam(params?.threadId)?.trim();
    if (!environmentId || !threadId) {
      return null;
    }

    return { hostId: environmentId, sessionId: threadId };
  } catch {
    return null;
  }
}

function threadShortcutLabel(thread: RecentSessionShortcut): string {
  const title = thread.title.trim();
  return title.length > 0
    ? title
    : m(msg("Thread", { $context: "fallback name for an untitled thread" }));
}

export function shortcutHref(action: Action): string | null {
  const href = action.params?.href;
  if (typeof href !== "string") {
    return null;
  }

  return href === NEW_TASK_SHORTCUT_HREF || THREAD_SHORTCUT_HREF_PATTERN.test(href) ? href : null;
}

export function withRecentSessionShortcut(
  current: ReadonlyArray<RecentSessionShortcut>,
  opened: RecentSessionShortcut,
): ReadonlyArray<RecentSessionShortcut> {
  const existing = current.find(
    (thread) =>
      thread.hostId === opened.hostId && thread.sessionId === opened.sessionId,
  );
  const title = opened.title.trim().length > 0 ? opened.title : (existing?.title ?? opened.title);
  if (current[0] === existing && existing !== undefined && existing.title === title) {
    return current;
  }

  return [
    { hostId: opened.hostId, sessionId: opened.sessionId, title },
    ...current.filter((thread) => thread !== existing),
  ].slice(0, MAX_RECENT_THREAD_SHORTCUTS);
}

export function buildShortcutActions(recents: ReadonlyArray<RecentSessionShortcut>): Action[] {
  return [
    {
      id: NEW_TASK_SHORTCUT_ID,
      title: m(msg("New task")),
      icon: SHORTCUT_ICON,
      params: { href: NEW_TASK_SHORTCUT_HREF },
    },
    ...recents.slice(0, MAX_RECENT_THREAD_SHORTCUTS).map((thread): Action => ({
      id: `thread:${threadShortcutHref(thread)}`,
      title: threadShortcutLabel(thread),
      icon: SHORTCUT_ICON,
      params: { href: threadShortcutHref(thread) },
    })),
  ];
}
