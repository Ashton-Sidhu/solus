import type { NotificationTarget } from "@solus/client-core/notifications/subjects/subject-module";
import type { ResourceRoute } from "../../../contexts/app/resource-routes";
import { serversStore } from "../../../contexts/connections/servers.store.svelte";

export function notificationRoute(target: NotificationTarget, title: string, serverId: string): ResourceRoute {
  switch (target.kind) {
    case "session":
      return { kind: "session", sessionId: target.sessionId, serverId };
    case "work":
      return { kind: "work", workId: target.workId, title, serverId, threadId: target.threadId, showsReview: target.revisionId !== undefined };
    case "issue":
      return { kind: "task", taskId: target.issueId, serverId };
    case "pull-request": {
      const { host, owner, repo, number, url } = target.pr;
      return { kind: "pull-request", target: { number, title, url: url ?? null, expectedRepo: { host, owner, repo } }, serverId, tab: target.tab };
    }
    case "automation":
      return { kind: "automation", automationId: target.automationId, serverId };
    case "app":
      return { kind: "app", slug: target.slug, route: target.route, serverId };
    case "machine":
      return { kind: "connections", serverId: serversStore.servers.find(({ uplink }) => uplink?.hostId === target.hostId)?.id };
    case "service":
      return { kind: "organization" };
  }
}
