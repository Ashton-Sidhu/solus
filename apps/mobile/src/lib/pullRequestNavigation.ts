import type { FolderEntry } from "@solus/contracts/types";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { parsePullRequestAnchor } from "@solus-mobile/lib/shared/pullRequestAnchor";
import { parsePullRequestLink, pullRequestLinkFolder } from "@solus-mobile/lib/shared/pull-request-link";

export interface PullRequestContext {
  readonly environmentId: string;
  readonly projectId: string;
  readonly pullRequests?: readonly {
    readonly url: string;
    readonly host: string;
    readonly repository: string;
    readonly number: number;
  }[];
}

export function sessionPullRequestContext(row: SessionRow): PullRequestContext {
  return {
    environmentId: row.hostId,
    projectId: row.placement.folderPath,
    pullRequests: row.pullRequests.flatMap((link) => {
      if (link.missing) return [];
      const [host, owner, repo] = link.repository.split("/");
      if (!host || !owner || !repo) return [];
      return [{ url: link.url, host, repository: owner + "/" + repo, number: link.number }];
    }),
  };
}

export function linkedPullRequestDestination(
  url: string,
  context: PullRequestContext | null,
): ReturnType<typeof nativePullRequestDestination> {
  const link = context?.pullRequests?.find((candidate) => candidate.url === url);
  if (!link || !context) return null;
  return {
    environmentId: context.environmentId,
    projectId: context.projectId,
    host: link.host,
    repository: link.repository,
    number: link.number,
  };
}

export function nativePullRequestDestination(
  url: string,
  context: { environmentId: string; projectId: string } | null,
  folders: readonly Pick<FolderEntry, "path" | "repositoryKey">[],
) {
  if (!context) return null;
  const link = parsePullRequestLink(url);
  const folder = link && pullRequestLinkFolder(link, folders, context.projectId);
  if (!link || !folder) return null;
  return {
    environmentId: context.environmentId,
    projectId: folder.path,
    repository: link.repository,
    number: link.number,
    host: link.host,
    ...(parsePullRequestAnchor(url) ? { navigationUrl: url } : {}),
  };
}
