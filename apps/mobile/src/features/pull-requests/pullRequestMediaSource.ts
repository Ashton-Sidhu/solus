import { resolveHostMediaUrl, type HostMediaRequest } from "@solus-mobile/features/files/host-media-url";
import { SOURCE_CONTROL_MEDIA_ASSET } from "@solus-mobile/lib/client/contracts/assets";
import { githubMediaUrl } from "@solus-mobile/lib/source-control/github-links";
import type { FilePreviewItem } from "../../components/ui/FilePreviewModal.types";
import { solus } from "../../runtime";

export interface PullRequestMediaLocation {
  readonly hostId: string;
  readonly projectPath: string;
  readonly repository?: string;
}

export function pullRequestMediaRequest(
  url: string,
  location: PullRequestMediaLocation | null,
): Extract<HostMediaRequest, { githubMediaUrl: string }> | null {
  const fetchUrl = githubMediaUrl(url)?.fetchUrl;
  return location && fetchUrl
    ? {
        githubMediaUrl: fetchUrl,
        ctx: solus.pullRequests.context(location.projectPath),
        ...(location.repository ? { repository: location.repository } : {}),
      }
    : null;
}

export function pullRequestMediaSource(url: string, location: PullRequestMediaLocation | null) {
  const request = pullRequestMediaRequest(url, location);
  if (!location || !request) return { uri: url };
  const { hostId } = location;
  return {
    environmentId: hostId,
    resource: {
      _tag: SOURCE_CONTROL_MEDIA_ASSET,
      cwd: location.projectPath,
      url: request.githubMediaUrl,
      ...(location.repository ? { repository: location.repository } : {}),
    },
    resolveUrl: (refresh?: boolean) => {
      const connection = solus.connections.connection(hostId);
      if (!connection) return Promise.reject(new Error("The host of this media is unavailable."));
      return resolveHostMediaUrl(connection, request, refresh);
    },
  };
}

export function pullRequestImageSource(
  url: string,
  location: PullRequestMediaLocation | null,
): FilePreviewItem {
  return { kind: "image", ...pullRequestMediaSource(url, location) };
}
