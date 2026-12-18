import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { MAX_VIDEO_UPLOAD_BYTES } from "@solus/contracts/media-types";
import { MAX_ATTACHMENT_UPLOAD_BYTES } from "@solus/contracts/rpc";
import type { ResolvedSharePayload, SharePayload } from "expo-sharing";
import { msg } from "gt-react-native";
import { z } from "zod";

import { m } from "../../i18n/messages";

import { MAX_IMAGE_SOURCE_BYTES } from "@solus/client-core/image-attachments";
import { fitComposerImage, fitComposerImageFile } from "../../lib/composerImageFit";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import { estimateBase64ByteSize } from "../../lib/base64";

const MAX_SHARED_ATTACHMENTS = 100;
const MAX_SHARED_IMAGE_BYTES = MAX_ATTACHMENT_UPLOAD_BYTES;
export const MAX_SHARED_FILE_BYTES = MAX_VIDEO_UPLOAD_BYTES;
const SHARED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export interface IncomingShareDraft {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly createdAt: string;
  readonly destination?: IncomingShareDestination;
  readonly text: string;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly warnings: ReadonlyArray<string>;
}

export interface IncomingShareDestination {
  readonly environmentId: string;
  readonly projectId: string;
}

const sharedAttachmentFields = {
  id: z.string(),
  name: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
};

const incomingShareDraftSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  createdAt: z.string(),
  destination: z.object({ environmentId: z.string(), projectId: z.string() }).optional(),
  text: z.string(),
  attachments: z.array(
    z.union([
      z
        .object({
          ...sharedAttachmentFields,
          type: z.literal("image"),
          previewUri: z.string(),
          fileUri: z.string().min(1).optional(),
          dataUrl: z.string().min(1).optional(),
        })
        .refine(({ fileUri, dataUrl }) => fileUri !== undefined || dataUrl !== undefined),
      z.object({ ...sharedAttachmentFields, type: z.literal("file"), fileUri: z.string() }),
    ]),
  ),
  warnings: z.array(z.string()),
});

export function decodeIncomingShareDraft(value: unknown): IncomingShareDraft {
  return incomingShareDraftSchema.parse(value);
}

function tooLargeWarning(name: string, maxBytes: number): string {
  const size = m(msg("{count} MB", { count: maxBytes / (1024 * 1024) }));
  return m(msg("''{name}'' exceeds the {size} attachment limit.", { name, size }));
}

function normalizedFileUriPath(uri: string): string | null {
  try {
    const url = new URL(uri);
    if (url.protocol !== "file:") {
      return null;
    }
    const path = decodeURIComponent(url.pathname);
    if (path.split("/").includes("..")) {
      return null;
    }
    return path.startsWith("/private/var/") ? path.slice("/private".length) : path;
  } catch {
    return null;
  }
}

export function isShareFileUriUnderOwnedRoots(
  uri: string,
  ownedRootUris: ReadonlyArray<string>,
): boolean {
  const path = normalizedFileUriPath(uri);
  if (path === null) {
    return false;
  }
  return ownedRootUris.some((rootUri) => {
    const rootPath = normalizedFileUriPath(rootUri);
    if (rootPath === null) {
      return false;
    }
    const root = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
    return path.startsWith(root) && path.length > root.length;
  });
}

export function isOwnedShareFileUri(
  uri: string,
  owned: {
    readonly platform: string;
    readonly cacheUri: string;
    readonly otherRootUris: ReadonlyArray<string>;
  },
): boolean {
  if (owned.platform !== "android") {
    return isShareFileUriUnderOwnedRoots(uri, [owned.cacheUri, ...owned.otherRootUris]);
  }
  const canonical = (fileUri: string) =>
    normalizedFileUriPath(fileUri)?.replace(/^\/data\/user\/0\//, "/data/data/");
  const path = canonical(uri);
  const cachePath = canonical(owned.cacheUri)?.replace(/\/*$/, "/");
  return (
    path !== undefined &&
    cachePath !== undefined &&
    path.startsWith(cachePath) &&
    /^expo-sharing\/[\da-f-]{36}\/[^/]+$/i.test(path.slice(cachePath.length))
  );
}

export interface IncomingShareFileReader {
  readonly readBase64: (uri: string) => Promise<string>;
  readonly removeOwnedFile: (uri: string) => Promise<void> | void;
  readonly persistFile?: (uri: string, name: string) => Promise<string>;
  readonly readSize?: (uri: string) => Promise<number | null>;
}

export function selectIncomingShareAttachmentsForServer(input: {
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly hasHostConnection: boolean;
}):
  | { readonly status: "pending" }
  | {
      readonly status: "ready";
      readonly attachments: ReadonlyArray<DraftComposerAttachment>;
      readonly warnings: ReadonlyArray<string>;
    } {
  const hasFiles = input.attachments.some((attachment) => attachment.type === "file");
  if (hasFiles && !input.hasHostConnection) {
    return { status: "pending" };
  }
  const attachments: DraftComposerAttachment[] = [];
  const warnings: string[] = [];
  for (const attachment of input.attachments) {
    if (attachment.type === "file" && attachment.sizeBytes > MAX_ATTACHMENT_UPLOAD_BYTES) {
      warnings.push(tooLargeWarning(attachment.name, MAX_ATTACHMENT_UPLOAD_BYTES));
      continue;
    }
    attachments.push(attachment);
  }
  return { status: "ready", attachments, warnings };
}

function sharedText(payloads: ReadonlyArray<SharePayload>): string {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const payload of payloads) {
    if (payload.shareType !== "text" && payload.shareType !== "url") {
      continue;
    }
    const value = payload.value.trim();
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    values.push(value);
  }
  return values.join("\n\n");
}

function resolvedImageFor(
  payload: SharePayload,
  index: number,
  resolvedPayloads: ReadonlyArray<ResolvedSharePayload>,
  consumedIndexes: Set<number>,
): ResolvedSharePayload | undefined {
  const sameIndex = resolvedPayloads[index];
  if (
    !consumedIndexes.has(index) &&
    sameIndex?.shareType === payload.shareType &&
    sameIndex.value === payload.value
  ) {
    consumedIndexes.add(index);
    return sameIndex;
  }
  const matchingIndex = resolvedPayloads.findIndex(
    (candidate, candidateIndex) =>
      !consumedIndexes.has(candidateIndex) &&
      candidate.shareType === payload.shareType &&
      candidate.value === payload.value,
  );
  if (matchingIndex < 0) {
    return undefined;
  }
  consumedIndexes.add(matchingIndex);
  return resolvedPayloads[matchingIndex];
}

async function releaseOwnedFiles(
  fileReader: IncomingShareFileReader,
  uris: ReadonlyArray<string | undefined>,
): Promise<void> {
  for (const uri of new Set(uris.filter((candidate): candidate is string => Boolean(candidate)))) {
    try {
      await fileReader.removeOwnedFile(uri);
    } catch {}
  }
}

function fallbackName(uri: string, index: number, mimeType: string): string {
  try {
    const pathName = new URL(uri).pathname.split("/").findLast((segment) => segment.length > 0);
    if (pathName) {
      return decodeURIComponent(pathName);
    }
  } catch {}
  const family = mimeType.split("/")[0]?.toLowerCase();
  const kind = family === "image" || family === "audio" || family === "video" ? family : "file";
  const extension =
    mimeType.split("/")[1]?.replace(/[^a-z0-9.+-]/gi, "") || (kind === "image" ? "png" : "bin");
  return `shared-${kind}-${index + 1}.${extension}`;
}

export async function buildIncomingShareDraft(input: {
  readonly payloads: ReadonlyArray<SharePayload>;
  readonly resolvedPayloads: ReadonlyArray<ResolvedSharePayload>;
  readonly fileReader: IncomingShareFileReader;
  readonly id: string;
  readonly createdAt: string;
}): Promise<IncomingShareDraft> {
  const attachments: DraftComposerAttachment[] = [];
  const warnings: string[] = [];
  const consumedResolvedPayloadIndexes = new Set<number>();
  let warnedAttachmentLimit = false;

  for (const [index, payload] of input.payloads.entries()) {
    if (
      payload.shareType !== "image" &&
      payload.shareType !== "file" &&
      payload.shareType !== "audio" &&
      payload.shareType !== "video"
    ) {
      continue;
    }
    const resolved = resolvedImageFor(
      payload,
      index,
      input.resolvedPayloads,
      consumedResolvedPayloadIndexes,
    );
    const uri = resolved?.contentUri ?? payload.value;
    if (attachments.length >= MAX_SHARED_ATTACHMENTS) {
      if (!warnedAttachmentLimit) {
        warnings.push(
          payload.shareType === "image"
            ? m(
                msg(
                  "{count, plural, other {Only the first {count} shared images were attached.}}",
                  { count: MAX_SHARED_ATTACHMENTS },
                ),
              )
            : m(
                msg("{count, plural, other {Only the first {count} shared files were attached.}}", {
                  count: MAX_SHARED_ATTACHMENTS,
                }),
              ),
        );
        warnedAttachmentLimit = true;
      }
      await releaseOwnedFiles(input.fileReader, [uri, payload.value]);
      continue;
    }

    const mimeType = (
      resolved?.contentMimeType ??
      payload.mimeType ??
      (payload.shareType === "image" ? "image/png" : "application/octet-stream")
    ).toLowerCase();
    const sharedName =
      typeof payload.originalName === "string" && payload.originalName.trim().length > 0
        ? payload.originalName
        : undefined;
    const name = resolved?.originalName ?? sharedName ?? fallbackName(uri, index, mimeType);
    if (payload.shareType !== "image" && !SHARED_IMAGE_MIME_TYPES.has(mimeType)) {
      if (!uri) {
        warnings.push(m(msg("One shared file could not be read.")));
        continue;
      }
      let persistedFileUri: string | undefined;
      let retainedFileUri: string | undefined;
      try {
        let sizeBytes = resolved?.contentSize ?? (await input.fileReader.readSize?.(uri)) ?? null;
        if (
          (sizeBytes === null || (sizeBytes === 0 && uri.startsWith("content:"))) &&
          input.fileReader.persistFile
        ) {
          persistedFileUri = await input.fileReader.persistFile(uri, name);
          sizeBytes = (await input.fileReader.readSize?.(persistedFileUri)) ?? null;
        }
        if (sizeBytes === null) {
          warnings.push(m(msg("The size of ''{name}'' could not be determined.", { name })));
          if (persistedFileUri) {
            await releaseOwnedFiles(input.fileReader, [persistedFileUri]);
          }
          continue;
        }
        if (sizeBytes <= 0) {
          warnings.push(m(msg("''{name}'' is empty or could not be read.", { name })));
          if (persistedFileUri) {
            await releaseOwnedFiles(input.fileReader, [persistedFileUri]);
          }
          continue;
        }
        if (sizeBytes > MAX_SHARED_FILE_BYTES) {
          warnings.push(tooLargeWarning(name, MAX_SHARED_FILE_BYTES));
          if (persistedFileUri) {
            await releaseOwnedFiles(input.fileReader, [persistedFileUri]);
          }
          continue;
        }
        if (persistedFileUri === undefined && input.fileReader.persistFile) {
          persistedFileUri = await input.fileReader.persistFile(uri, name);
          const storedSize = (await input.fileReader.readSize?.(persistedFileUri)) ?? null;
          if (storedSize !== null) {
            sizeBytes = storedSize;
          }
          if (sizeBytes <= 0) {
            warnings.push(m(msg("''{name}'' is empty or could not be read.", { name })));
            await releaseOwnedFiles(input.fileReader, [persistedFileUri]);
            continue;
          }
          if (sizeBytes > MAX_SHARED_FILE_BYTES) {
            warnings.push(tooLargeWarning(name, MAX_SHARED_FILE_BYTES));
            await releaseOwnedFiles(input.fileReader, [persistedFileUri]);
            continue;
          }
        }
        attachments.push({
          id: `${input.id}-file-${index}`,
          type: "file",
          name,
          mimeType,
          sizeBytes,
          fileUri: persistedFileUri ?? uri,
        });
        retainedFileUri = persistedFileUri ?? uri;
      } catch (error) {
        warnings.push(
          error instanceof Error
            ? (errorDisplayMessage(error, m) ?? error.message)
            : m(msg("Could not read ''{name}''.", { name })),
        );
        if (persistedFileUri !== undefined) {
          await releaseOwnedFiles(input.fileReader, [persistedFileUri]);
        }
      } finally {
        await releaseOwnedFiles(
          input.fileReader,
          [uri, payload.value].filter((candidate) => candidate !== retainedFileUri),
        );
      }
      continue;
    }
    if (!uri || !mimeType.startsWith("image/")) {
      warnings.push(m(msg("One shared item was not a supported image.")));
      await releaseOwnedFiles(input.fileReader, [uri, payload.value]);
      continue;
    }
    if (!SHARED_IMAGE_MIME_TYPES.has(mimeType)) {
      warnings.push(m(msg("''{name}'' is not a supported image type.", { name })));
      await releaseOwnedFiles(input.fileReader, [uri, payload.value]);
      continue;
    }
    let persistedImageUri: string | undefined;
    let retainedImageUri: string | undefined;
    try {
      const sourceSize = (await input.fileReader.readSize?.(uri)) ?? resolved?.contentSize;
      if (sourceSize != null && sourceSize > MAX_IMAGE_SOURCE_BYTES) {
        warnings.push(tooLargeWarning(name, MAX_IMAGE_SOURCE_BYTES));
        continue;
      }
      if (input.fileReader.persistFile) {
        const fitted = await fitComposerImageFile({ uri, mimeType, sizeBytes: sourceSize ?? undefined });
        try {
          persistedImageUri = await input.fileReader.persistFile(fitted?.uri ?? uri, name);
        } finally {
          if (fitted) {
            const { File } = await import("expo-file-system");
            const temporary = new File(fitted.uri);
            if (temporary.exists) temporary.delete();
          }
        }
        const sizeBytes = (await input.fileReader.readSize?.(persistedImageUri)) ?? null;
        if (sizeBytes === null || sizeBytes <= 0) {
          warnings.push(m(msg("''{name}'' is empty or could not be read.", { name })));
          continue;
        }
        if (sizeBytes > MAX_SHARED_IMAGE_BYTES) {
          warnings.push(tooLargeWarning(name, MAX_SHARED_IMAGE_BYTES));
          continue;
        }
        attachments.push({
          id: `${input.id}-image-${index}`,
          type: "image",
          name,
          mimeType,
          sizeBytes,
          fileUri: persistedImageUri,
          previewUri: persistedImageUri,
        });
        retainedImageUri = persistedImageUri;
        continue;
      }
      const sharedBase64 = await input.fileReader.readBase64(uri);
      const fitted = await fitComposerImage({
        uri: `data:${mimeType};base64,${sharedBase64}`,
        mimeType,
        base64: sharedBase64,
      });
      const base64 = fitted?.base64 ?? sharedBase64;
      const decodedSize = estimateBase64ByteSize(base64);
      if (decodedSize <= 0 || decodedSize > MAX_SHARED_IMAGE_BYTES) {
        warnings.push(m(msg("''{name}'' exceeds the 10 MB attachment limit.", { name })));
        continue;
      }
      const dataUrl = `data:${mimeType};base64,${base64}`;
      attachments.push({
        id: `${input.id}-image-${index}`,
        type: "image",
        name,
        mimeType,
        sizeBytes: decodedSize,
        dataUrl,
        previewUri: dataUrl,
      });
    } catch {
      warnings.push(m(msg("Could not read ''{name}''.", { name })));
    } finally {
      await releaseOwnedFiles(
        input.fileReader,
        [uri, payload.value, persistedImageUri].filter(
          (candidate) => candidate !== retainedImageUri,
        ),
      );
    }
  }

  return {
    schemaVersion: 1,
    id: input.id,
    createdAt: input.createdAt,
    text: sharedText(input.payloads),
    attachments,
    warnings,
  };
}

export function hasIncomingShareContent(draft: IncomingShareDraft): boolean {
  return draft.text.trim().length > 0 || draft.attachments.length > 0;
}
