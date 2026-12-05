import type { NavigationState } from "@react-navigation/native";
import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  type IssueListEntry,
  type IssueRef,
} from "@t3tools/contracts";

export type IssueParams = {
  readonly environmentId: string;
  readonly projectId: string;
  readonly tracker: string;
  readonly host?: string;
  readonly scope: string;
  readonly issueKey: string;
  readonly issueUrl?: string;
  readonly solusTaskId?: string;
  readonly initialSummary?: IssueListEntry & { readonly solusTaskId?: string };
};

export function issueTarget(params: IssueParams) {
  const taskId = params.solusTaskId ?? params.initialSummary?.solusTaskId;
  const input: IssueRef & { taskId?: string; issueUrl?: string } = {
    projectId: ProjectId.make(params.projectId),
    tracker: IssueTrackerKind.make(params.tracker),
    ...(params.host ? { host: params.host } : {}),
    scope: params.scope,
    key: params.issueKey,
    ...(taskId && { taskId }),
    ...(params.issueUrl && { issueUrl: params.issueUrl }),
  };
  return { environmentId: EnvironmentId.make(params.environmentId), input };
}

export function issueIdentity({ initialSummary, ...identity }: IssueParams) {
  const taskId = identity.solusTaskId ?? initialSummary?.solusTaskId;
  return taskId ? { ...identity, solusTaskId: taskId } : identity;
}

export function issueParamsKey(
  params: Pick<IssueParams, "environmentId" | "projectId" | "host" | "scope" | "issueKey">,
) {
  return [
    params.environmentId,
    params.projectId,
    (params.host ?? "").toLowerCase(),
    params.scope.toLowerCase(),
    params.issueKey,
  ].join("\u0000");
}

export function isSelectedIssueRow(
  selectedKey: string | null | undefined,
  row: Readonly<Record<"environmentId" | "projectId" | "host" | "scope" | "key", string>>,
) {
  return [row.host, ""].some(
    (host) => selectedKey === issueParamsKey({ ...row, issueKey: row.key, host }),
  );
}

export function selectedIssueKeyOf(params: object | undefined) {
  const value = params as Partial<Record<keyof IssueParams, unknown>> | undefined;
  return typeof value?.environmentId === "string" &&
    typeof value.projectId === "string" &&
    typeof value.scope === "string" &&
    typeof value.issueKey === "string"
    ? issueParamsKey({
        environmentId: value.environmentId,
        projectId: value.projectId,
        scope: value.scope,
        issueKey: value.issueKey,
        ...(typeof value.host === "string" ? { host: value.host } : {}),
      })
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
