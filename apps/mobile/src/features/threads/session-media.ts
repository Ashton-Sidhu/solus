import type { FilePreviewItem, FilePreviewSource } from "../../components/ui/FilePreviewModal.types";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { projectContext } from "@solus-mobile/features/conversation/lib/ipc-context";
import {
  resolveHostMedia,
  resolveHostMediaUrl,
  type HostMediaRequest,
} from "@solus-mobile/features/files/host-media-url";
import { solus } from "../../runtime";

export type Source = { assetId: string } | { path: string } | { uri: string };

export function conversationImageSource(href: string): Source {
  if (/^(?:https?:\/\/|data:image\/)/i.test(href)) return { uri: href };
  return href.startsWith("asset://") ? { assetId: href.slice(8) } : { path: href };
}
export function hostRequest(store: ConversationStore, source: Source): HostMediaRequest | null {
  const { run } = store.controller;
  return "path" in source
    ? { path: source.path, ctx: projectContext(run.workingDirectory, run.organizationId) }
    : "assetId" in source
      ? source
      : null;
}
export async function resolveConversationImage(
  store: ConversationStore,
  href: string,
  refresh = false,
): Promise<{ uri: string; cacheKey?: string }> {
  const source = conversationImageSource(href);
  if ("uri" in source) return source;
  const connection = solus.connections.connection(store.controller.hostId);
  const request = hostRequest(store, source);
  if (!connection || !request) throw new Error("The image host is unavailable.");
  const { url, cacheKey } = await resolveHostMedia(connection, request, refresh);
  return { uri: url, cacheKey };
}

export interface ConversationImage {
  readonly source: Source;
  readonly label: string;
}

export function conversationImagePreview(
  store: ConversationStore,
  source: Source,
  uri: string,
  name: string,
  gallery?: readonly ConversationImage[],
): FilePreviewSource {
  const selected = conversationImageResource(store, source, name) ?? { kind: "image", name, uri };
  if (!gallery) return selected;
  return {
    ...selected,
    gallery: gallery.flatMap((slide) => conversationImageResource(store, slide.source, slide.label) ?? []),
  };
}

function conversationImageResource(
  store: ConversationStore,
  source: Source,
  name: string,
): FilePreviewItem | null {
  const image = { kind: "image" as const, name };
  if ("uri" in source) return { ...image, uri: source.uri };
  const { hostId, run } = store.controller;
  const connection = solus.connections.connection(hostId);
  const request = hostRequest(store, source);
  if (!connection || !request) return null;
  return {
    ...image,
    environmentId: hostId,
    resource: "assetId" in source
      ? { _tag: "attachment", attachmentId: source.assetId }
      : { _tag: "media-file", threadId: run.sessionId, path: source.path, hostOnly: true },
    resolveUrl: (refresh) => resolveHostMediaUrl(connection, request, refresh),
  };
}
