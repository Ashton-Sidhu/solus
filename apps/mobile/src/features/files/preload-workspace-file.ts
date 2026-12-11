import { isWorkspaceBrowserPreviewPath } from "@solus-mobile/lib/shared/filePreview";
import { isWorkspaceImagePreviewPath } from "@solus-mobile/lib/shared/mediaPreview";

import { solus } from "../../runtime";
import { isVideoPreviewFile } from "./filePath";
import { prepareSourceFileDocument } from "./source-file-document";
import { MAX_IMMEDIATE_HIGHLIGHT_CHARACTERS, sourceHighlight } from "./sourceHighlightingState";
import type { HighlightScheme } from "../../lib/highlights";

const inFlightPreloads = new Set<string>();

export function preloadWorkspaceFileContents(input: {
  readonly cwd: string;
  readonly hostId: string;
  readonly relativePath: string;
  readonly theme: HighlightScheme;
}): void {
  if (
    !solus.connections.may(input.hostId, "host.files.read") ||
    isWorkspaceBrowserPreviewPath(input.relativePath) ||
    isWorkspaceImagePreviewPath(input.relativePath) ||
    isVideoPreviewFile(input.relativePath)
  ) {
    return;
  }

  const key = solus.files.previewKey(input.hostId, input.cwd, input.relativePath);
  if (inFlightPreloads.has(key)) {
    return;
  }
  inFlightPreloads.add(key);
  void solus.files.previews
    .fetch(key)
    .then(
      (preview) => {
        if (preview.kind !== "text") return;
        const document = prepareSourceFileDocument(preview.contents);
        if (document.contents.length <= MAX_IMMEDIATE_HIGHLIGHT_CHARACTERS) {
          sourceHighlight({
            path: input.relativePath,
            contents: document.contents,
            theme: input.theme,
          });
        }
      },
      () => {},
    )
    .finally(() => {
      inFlightPreloads.delete(key);
    });
}
