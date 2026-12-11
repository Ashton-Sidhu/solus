import type { PullRequestRef } from "@solus-mobile/features/prs/pull-request-directory";
import { useMemo } from "react";

export type PullRequestParams = {
  readonly environmentId: string;
  readonly projectId: string;
  readonly repository: string;
  readonly number: number;
  readonly host?: string;
  readonly navigationUrl?: string;
  readonly navigationId?: number;
};

export type PullRequestDiffParams = PullRequestParams & { readonly commit?: string };

export function pullRequestParams(params: PullRequestParams): PullRequestParams {
  return {
    environmentId: params.environmentId,
    projectId: params.projectId,
    repository: params.repository,
    number: params.number,
    ...(params.host === undefined ? {} : { host: params.host }),
    ...(params.navigationUrl === undefined ? {} : { navigationUrl: params.navigationUrl }),
    ...(params.navigationId === undefined ? {} : { navigationId: params.navigationId }),
  };
}

export function pullRequestRef(
  params: Pick<PullRequestParams, "environmentId" | "projectId" | "number">,
): PullRequestRef {
  return { hostId: params.environmentId, projectPath: params.projectId, number: params.number };
}

export function usePullRequestRef(
  params: Pick<PullRequestParams, "environmentId" | "projectId" | "number">,
): PullRequestRef {
  const { environmentId, projectId, number } = params;
  return useMemo(
    () => ({ hostId: environmentId, projectPath: projectId, number }),
    [environmentId, projectId, number],
  );
}
