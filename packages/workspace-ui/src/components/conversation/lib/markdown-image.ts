import { requestFilePreview, type FilePreviewRequest } from "../../../lib/filePreview";
import { chatPreferences } from "../../../lib/chat-preferences.svelte";
import { getContext, setContext } from "svelte";
import type { IpcContext } from "@solus/contracts/types";
import type { HostApi } from "@solus/client-core/host-api";
import { videoMimeType } from "@solus/contracts/media-types";
import { isWindowsHostPath, joinHostPath } from "@solus/contracts/host-path";

const MARKDOWN_IMAGE_CONTEXT = Symbol("markdown-image-context");

export interface MarkdownImageContext {
  tabId?: () => string;
  diffFor?: (path: string) => (() => void) | undefined;
  cwd: () => string | undefined;
  serverId: () => string | undefined;
  ctx: () => IpcContext | undefined;
  api: () => HostApi | undefined;
  repository?: () => string | undefined;
}

export function setMarkdownImageContext(context: MarkdownImageContext): void {
  setContext(MARKDOWN_IMAGE_CONTEXT, context);
}

export function getMarkdownImageContext(): MarkdownImageContext | undefined {
  return getContext<MarkdownImageContext | undefined>(MARKDOWN_IMAGE_CONTEXT);
}

export function previewChatFile(file: FilePreviewRequest, host: MarkdownImageContext | undefined, fallbackTabId: string) {
  requestFilePreview({
    ...file,
    tabId: host?.tabId?.() ?? fallbackTabId,
    dialog: chatPreferences.fileDialog.enabled && !/[\\/]$/.test(file.path),
    source: { serverId: host?.serverId(), cwd: host?.cwd(), ctx: host?.ctx() },
  });
}

const ASSET_URI = /^asset:\/\/([a-f0-9]{64}\.[a-z0-9][a-z0-9+_-]{0,15})$/i;

export function markdownAssetId(href: string): string | null {
  return href.trim().match(ASSET_URI)?.[1].toLowerCase() ?? null;
}

export function markdownImagePath(href: string, cwd: string | undefined): string | null {
  const trimmed = href.trim();
  const isFileUrl = /^file:/i.test(trimmed);
  if (!trimmed || ((!cwd || cwd === "~") && !isFileUrl)) return null;
  if (isWindowsHostPath(trimmed)) return trimmed;
  if (
    trimmed.startsWith("//") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("?") ||
    (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !isFileUrl)
  ) {
    return null;
  }

  try {
    if (isFileUrl) return decodeURIComponent(new URL(trimmed).pathname);
    if (isWindowsHostPath(cwd!)) {
      const relative = decodeURIComponent(trimmed.split(/[?#]/, 1)[0]).replace(/^(?:\.[\\/])+/, "");
      return joinHostPath(cwd!, relative);
    }
    return decodeURIComponent(
      new URL(trimmed, `file://${cwd!.replace(/\/+$/, "")}/`).pathname,
    );
  } catch {
    return null;
  }
}

export function isMarkdownVideo(
  href: string,
  path: string | null,
  assetId: string | null,
): boolean {
  let name = assetId ?? path;
  if (name === null) {
    try {
      name = new URL(href.trim()).pathname;
    } catch {
      name = href.trim().split(/[?#]/, 1)[0];
    }
  }
  return videoMimeType({ name }) !== null;
}

export function markdownImageFileName(href: string, path: string | null, assetId: string | null): string | null {
  if (assetId) return null;
  const source = path ?? href.trim().split(/[?#]/, 1)[0];
  return source.split(/[\\/]/).filter(Boolean).pop() ?? null;
}

export function knownImageWidth(size: { width: number; height: number }, maxHeightRem?: number): string {
  return maxHeightRem === undefined ? `${size.width}px` : `min(${size.width}px, ${(maxHeightRem * size.width) / size.height}rem)`;
}
