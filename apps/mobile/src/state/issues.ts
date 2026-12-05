import { commentOnIssue, moveIssue, settleIssueComment, taskEditCandidates, updateIssue } from "../solus/source-control-actions";
import { hostQueryScope, useHostQueryTargets } from "./host-query-scope";
import { useEffect } from "react";
import { solus } from "../solus/runtime";
import { solusIssueList, solusIssueDetail, solusIssueCandidates } from "../solus/source-control";
import {
  createIssueEnvironmentAtoms,
  createMergedIssueCandidatesAtoms,
  createMergedIssueListAtoms,
  type IssueCandidatesTarget,
  type IssueListTarget,
} from "@t3tools/client-runtime/state/issues";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";
import { formatEnvironmentQueryError } from "./query";

export const issueEnvironment = {
  ...createIssueEnvironmentAtoms(connectionAtomRuntime),
  list: solusIssueList,
  detail: solusIssueDetail,
  candidates: solusIssueCandidates,
  editCandidates: taskEditCandidates,
  update: updateIssue,
  comment: commentOnIssue,
  settleComment: settleIssueComment,
  setState: moveIssue,
};

const mergedIssueLists = createMergedIssueListAtoms(
  {
    list: issueEnvironment.list,
    refreshList: (registry, target) => registry.refresh(issueEnvironment.list(target)),
  },
  formatEnvironmentQueryError,
);

export function useIssueList(targets: ReadonlyArray<IssueListTarget>) {
  const scoped = useHostQueryTargets(targets);
  const hostsKey = JSON.stringify(scoped.map((target) => [target.environmentId, target.scope]));
  useEffect(() => {
    const hosts: [EnvironmentId, string][] = JSON.parse(hostsKey);
    const stops = hosts.flatMap(([id]) => {
      const connection = solus.connections.connection(id);
      if (!connection) return [];
      let timer: ReturnType<typeof setTimeout>;
      const refresh = () => {
        clearTimeout(timer);
        timer = setTimeout(() => refreshIssueLists(id), 200);
      };
      return [
        connection.events.subscribe("issues.sourcesChanged", refresh),
        connection.events.subscribe("issues.invalidated", refresh),
        () => clearTimeout(timer),
      ];
    });
    return () => stops.forEach((stop) => stop());
  }, [hostsKey]);
  const list = mergedIssueLists.atom(scoped);
  const view = useAtomValue(list);
  return {
    ...view,
    readAnswers: () => appAtomRegistry.get(list).answers,
    refresh: () => mergedIssueLists.refresh(appAtomRegistry, scoped, "manual"),
  };
}

export function refreshIssueLists(environmentId: EnvironmentId) {
  mergedIssueLists.refreshEnvironment(appAtomRegistry, environmentId);
}

const mergedIssueCandidates = createMergedIssueCandidatesAtoms(
  issueEnvironment.candidates,
  formatEnvironmentQueryError,
);

export function useIssueFilterCandidates(targets: ReadonlyArray<IssueCandidatesTarget>) {
  return useAtomValue(mergedIssueCandidates.atom(useHostQueryTargets(targets)));
}

export function refreshIssueFilterCandidates(targets: ReadonlyArray<IssueCandidatesTarget>) {
  mergedIssueCandidates.retry(
    appAtomRegistry,
    targets.map((target) => ({ ...target, scope: hostQueryScope(target.environmentId) })),
  );
}
