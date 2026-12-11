import type { NewNotification } from "@solus/client-core/notifications/hub-client";
import { notificationTarget } from "@solus/client-core/notifications/subjects/index";
import type { NotificationTarget } from "@solus/client-core/notifications/subjects/subject-module";
import { repositoryKeyOf } from "@solus/contracts/repository-key";
import { openResourceInWorkspace } from "../../../contexts/app/resource-routes";
import type { SettingsContext } from "../../../contexts/app/settings.context.svelte";
import type { NotificationAlertHost } from "../../../contexts/notifications/notification-hub.store.svelte";
import type { RouteRef } from "../../../contexts/workspace/routing";
import { sessionListStore } from "../../../contexts/workspace/session-list.store.svelte";
import type { WorkspaceContext } from "../../../contexts/workspace/workspace.context.svelte";
import { requestInputFocus } from "../../../lib/inputFocus";
import { notificationAlertIcon } from "./notification-app-tile";
import { notificationRoute } from "./notification-route";

export function notificationAlertHost(session: WorkspaceContext, settings: SettingsContext): NotificationAlertHost {
  return {
    settings: () => settings.notifications,
    isLookingAt: ({ event, source }) => {
      const target = notificationTarget(event);
      return target !== null && isLookingAt(session, target, source.serverId);
    },
    isSnoozed: ({ event: { facts, subject } }) =>
      facts.kind === "session.finished" && subject.kind === "session"
      && (sessionListStore.stateFor(subject.sessionId)?.snoozedUntil ?? 0) > Date.now(),
    icon: ({ event, source }) => notificationAlertIcon(event.subject, source.serverId).catch(() => null),
    open: (added) => open(session, added),
  };
}

function open(session: WorkspaceContext, { event, notification, source: { serverId } }: NewNotification): void {
  const target = notificationTarget(event);
  if (!target) return;
  if (target.kind === "session") {
    session.openRoute({ name: "chat", params: { sessionId: target.sessionId, serverId } });
    requestInputFocus();
  } else {
    openResourceInWorkspace(session, notificationRoute(target, notification.title, serverId));
  }
}

function isLookingAt(session: WorkspaceContext, target: NotificationTarget, serverId: string): boolean {
  const isMainWindowInFront = document.visibilityState === "visible" && document.hasFocus();
  if (target.kind === "session") {
    const { sessionId } = target;
    const { sessionWindows } = session;
    const isInFront = sessionWindows.isOpen(sessionId) ? sessionWindows.hasFocus(sessionId) : isMainWindowInFront;
    return isInFront && session.isSessionVisibleOnHost(serverId, sessionId);
  }
  if (!isMainWindowInFront) return false;
  const { destination, companionSurface } = session.router;
  return [destination, companionSurface].some((route) => route !== null && showsTarget(route, target));
}

function showsTarget(route: RouteRef, target: NotificationTarget): boolean {
  switch (route.name) {
    case "work": return target.kind === "work" && route.params.workId === target.workId;
    case "task": return target.kind === "issue" && route.params.taskId === target.issueId;
    case "automation":
    case "automations": return target.kind === "automation" && route.params.automationId === target.automationId;
    case "app": return target.kind === "app" && route.params.slug === target.slug;
    case "prReview": {
      const { number, expectedRepo } = route.params;
      return target.kind === "pull-request" && number === target.pr.number
        && expectedRepo !== undefined && repositoryKeyOf(expectedRepo) === repositoryKeyOf(target.pr);
    }
    default: return false;
  }
}
