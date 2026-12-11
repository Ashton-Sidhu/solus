import type { NavigationState } from "@react-navigation/native";
import { issueRowKey } from "@solus-mobile/features/issues/lib/issue-list";
import type { IssueTarget } from "@solus-mobile/features/issues/lib/issue-view";
import type { IssueSummary } from "@solus/contracts/task-types";

const EXTERNAL_TRACKER = "external";

export type IssueParams = {
  readonly environmentId: string;
  readonly projectId: string;
  readonly tracker: string;
  readonly host?: string;
  readonly scope: string;
  readonly issueKey: string;
  readonly issueUrl?: string;
};

export function listedIssueParams(
  hostId: string,
  task: Pick<IssueSummary, "id" | "providerId">,
): IssueParams {
  return {
    environmentId: hostId,
    projectId: "~",
    tracker: task.providerId,
    scope: task.providerId,
    issueKey: task.id,
  };
}

export function externalIssueParams(hostId: string, address: URL): IssueParams {
  return {
    environmentId: hostId,
    projectId: "~",
    tracker: EXTERNAL_TRACKER,
    host: address.hostname,
    scope: address.hostname,
    issueKey: address.href,
    issueUrl: address.href,
  };
}

export function issueOf(params: IssueParams): {
  readonly hostId: string;
  readonly taskId: string | null;
  readonly target: IssueTarget;
} {
  const url = params.issueUrl ?? (params.tracker === EXTERNAL_TRACKER ? params.issueKey : null);
  return url === null
    ? { hostId: params.environmentId, taskId: params.issueKey, target: { taskId: params.issueKey } }
    : { hostId: params.environmentId, taskId: null, target: { url } };
}

export function issueParamsKey(params: Pick<IssueParams, "environmentId" | "issueKey">) {
  return issueRowKey(params.environmentId, params.issueKey);
}

export function selectedIssueKeyOf(params: object | undefined) {
  const value: { readonly environmentId?: unknown; readonly issueKey?: unknown } | undefined =
    params;
  return typeof value?.environmentId === "string" && typeof value.issueKey === "string"
    ? issueParamsKey({ environmentId: value.environmentId, issueKey: value.issueKey })
    : null;
}

export function selectedIssueKey(state: Pick<NavigationState, "routes" | "index">) {
  for (let index = state.index; index >= 0; index--) {
    const route = state.routes[index];
    if (!route) continue;
    if (route.name === "Home" || !route.name.startsWith("Issue")) return null;
    const key = selectedIssueKeyOf(route.params);
    if (key !== null || route.name === "Issue") return key;
  }
  return null;
}
