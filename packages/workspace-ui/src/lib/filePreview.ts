import { mediaTypeFor } from "@solus/contracts/media-types";
import type { BrowserSnapshotRef } from "@solus/contracts/browser-types";
import type { IpcContext } from "@solus/contracts/types";
import { focusedOwnerWindow } from "./owner-window";
import { requestInputFocus } from "./inputFocus";
import { splitFileLine } from "./file-href";

export const FILE_PREVIEW_EVENT = "solus:preview-file";

export interface FilePreviewRequest {
  path: string;
  dialog?: boolean;
  line?: number;
  tabId?: string;
  mediaKind?: "image" | "video";
  gallery?: readonly string[];
  imageNames?: ReadonlyMap<string, string>;
  snapshots?: readonly BrowserSnapshotRef[];
  source?: { serverId?: string; cwd?: string; ctx?: IpcContext; repository?: string };
}

export function filePreviewMediaKind(path: string): "image" | "video" | null {
  if (/^data:image\//i.test(path)) return "image";
  if (/^data:video\//i.test(path)) return "video";
  const kind = mediaTypeFor(path.split(/[?#]/, 1)[0])?.kind;
  return kind === "image" || kind === "video" ? kind : null;
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function parseFileHref(href: string): FilePreviewRequest | null {
  if (!href || href.startsWith("#")) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith("file://")) {
    return null;
  }

  const lineAnchor = /#L(\d+)(?:C\d+)?(?:-L?\d+)?$/i.exec(href);
  let rawPath = href;
  if (href.startsWith("file://")) {
    try {
      rawPath = new URL(href).pathname;
    } catch {
      return null;
    }
  }

  rawPath = decodePath(rawPath.split(/[?#]/, 1)[0] ?? "");
  if (!rawPath) return null;

  const target = splitFileLine(rawPath);
  return lineAnchor ? { ...target, line: Number(lineAnchor[1]) } : target;
}

export function requestFilePreview(request: FilePreviewRequest) {
  const owner = focusedOwnerWindow() ?? window;
  owner.dispatchEvent(
    new CustomEvent<FilePreviewRequest>(FILE_PREVIEW_EVENT, {
      detail: request,
    }),
  );
  if (owner === window && !request.dialog && !request.mediaKind && !filePreviewMediaKind(request.path)) requestInputFocus();
}
