import { isAssetNotFoundError } from "@solus-mobile/lib/client/contracts/assets";
import { useCallback } from "react";
import { resolveMobileMarkdownMediaSource } from "../lib/markdownMediaSource";
import { normalizeNativeMarkdownUrl } from "../lib/markdownLinks";
import { solus } from "../runtime";
import type { MarkdownImageSourceResolver } from "./SelectableMarkdownText.types";

export function useMarkdownImageSource(props: {
  readonly environmentId: string;
  readonly threadId: string | null;
  readonly workspaceRoot: string | null;
  readonly captured?: boolean;
}): MarkdownImageSourceResolver {
  const { environmentId, threadId, workspaceRoot, captured } = props;
  return useCallback(
    async (image) => {
      const media = resolveMobileMarkdownMediaSource(image.href, {
        threadId: threadId ?? undefined,
        workspaceRoot,
        imageEmbed: true,
      });
      if (media?.access === "direct") return { uri: normalizeNativeMarkdownUrl(media.uri) };
      if (captured || !media || media.access !== "environment")
        throw new Error("Markdown image is unavailable");
      try {
        const uri = await solus.assetUrls.refresh(environmentId, media.resource);
        if (!uri) throw new Error("Could not authorize Markdown image");
        return { uri };
      } catch (error) {
        if (!isAssetNotFoundError(error)) throw error;
        return { uri: "data:image/png;base64," };
      }
    },
    [captured, environmentId, threadId, workspaceRoot],
  );
}
