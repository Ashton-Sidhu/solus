import {
  SOURCE_CONTROL_MEDIA_ASSET,
  type AssetResource,
} from "@solus-mobile/lib/client/contracts/assets";
import { githubMediaUrl } from "@solus-mobile/lib/source-control/github-links";
import type { ImageSource } from "expo-image";

export function assetImageCacheKey(
  environmentId: string,
  resource: AssetResource,
  fileRevision?: string,
): string | undefined {
  switch (resource._tag) {
    case "attachment":
      if (resource.attachmentId.startsWith("upload:")) return undefined;
      return `t3-attachment:${JSON.stringify([environmentId, resource.attachmentId])}`;
    case SOURCE_CONTROL_MEDIA_ASSET: {
      const media = githubMediaUrl(resource.url);
      return media?.immutable
        ? `t3-media:${JSON.stringify([environmentId, media.fetchUrl])}`
        : undefined;
    }
    case "media-file":
    case "workspace-file":
    case "draft-workspace-file":
      return fileRevision === undefined
        ? undefined
        : `t3-file:${JSON.stringify([
            environmentId,
            resource._tag === "draft-workspace-file" ? resource.cwd : resource.threadId,
            resource.path,
            fileRevision,
          ])}`;
    case "tool-output-image":
      return undefined;
  }
}

export function assetImageSource(
  environmentId: string,
  resource: AssetResource,
  uri: string,
  fileRevision?: string,
): ImageSource {
  const cacheKey = assetImageCacheKey(environmentId, resource, fileRevision);
  return cacheKey === undefined ? { uri } : { uri, cacheKey };
}
