import type { LinkedSessionTarget } from "@solus/contracts/linked-sessions";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { mobileHost } from "../state/mobile-host";
import { hostQuery } from "./host-query";
import { sourceControlApi } from "./source-control";

const readLinkedSessions = hostQuery(async (id, input: LinkedSessionTarget) => {
  const rows = await sourceControlApi(id).linkedSessions(input);
  return {
    threads: rows.map(row => ({
      id: ThreadId.make(row.sessionId),
      projectId: ProjectId.make(row.projectPath),
      title: row.title,
      archivedAt: row.archivedAt === null ? null : new Date(row.archivedAt).toISOString(),
      settled: row.settled,
    })),
  };
});

const linkedSessions = Atom.family((key: string) => {
  const [environmentId, input]: [EnvironmentId, LinkedSessionTarget] = JSON.parse(key);
  const source = readLinkedSessions({ environmentId, input });
  return Atom.readable(get => {
    const host = get(mobileHost(environmentId));
    if (host) {
      const refresh = () => get.refresh(source);
      const stopLinks = input.kind === "issue"
        ? host.events.subscribe("issues.invalidated", ({ issueId }) => {
          if (issueId === undefined || issueId === input.taskId) refresh();
        })
        : host.events.subscribe("session.pullRequestsChanged", refresh);
      const stopView = host.events.subscribe("session.viewChanged", refresh);
      const stopShare = host.events.subscribe("share.changed", refresh);
      const stopTitle = host.events.subscribe("session.titleChanged", refresh);
      const stopState = host.events.subscribe("session.stateChanged", refresh);
      get.addFinalizer(() => { stopLinks(); stopView(); stopShare(); stopTitle(); stopState(); });
    }
    return get(source);
  }, refresh => refresh(source));
});

export function relatedSessions(environmentId: EnvironmentId, target: LinkedSessionTarget) {
  return linkedSessions(JSON.stringify([environmentId, target]));
}
