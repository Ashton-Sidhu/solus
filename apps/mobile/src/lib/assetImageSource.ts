import {
  SOURCE_CONTROL_MEDIA_ASSET,
  type AssetResource,
} from "@solus-mobile/lib/client/contracts/assets";

export function assetImageCacheKey(
  environmentId: string,
  resource: AssetResource,
  fileRevision?: string,
): string | undefined {
  switch (resource._tag) {
    case "attachment":
      if (resource.attachmentId.startsWith("upload:")) return undefined;
      return `t3-attachment:${JSON.stringify([environmentId, resource.attachmentId])}`;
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
    case SOURCE_CONTROL_MEDIA_ASSET:
    case "tool-output-image":
      return undefined;
  }
}
