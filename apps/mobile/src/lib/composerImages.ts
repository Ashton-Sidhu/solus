import {
  clampFileAttachmentUploadBytes,
  fileAttachmentTooLargeMessage,
} from "@solus-mobile/lib/client/state/attachments";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import {
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@solus-mobile/lib/client/contracts/chatAttachment";
import type { DocumentPickerResult } from "expo-document-picker";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";
import { MAX_IMAGE_SOURCE_BYTES, MAX_IMAGE_SOURCE_PIXELS } from "@solus/client-core/image-attachments";
import {
  COMPOSER_ATTACHMENT_DIRECTORY,
  isComposerAttachmentFileRetained,
  resolveOwnedComposerAttachmentFileUri,
} from "./composerAttachmentFiles";
import { imageMimeType } from "@solus-mobile/lib/shared/image";
import { imageMimeTypeFromBytes } from "@solus/contracts/media-types";
import { videoMimeType } from "@solus-mobile/lib/shared/video";
import { fitComposerImageFile, readImageHeaderBytes, renderPhotoFile } from "./composerImageFit";
import { readImageDimensions } from "@solus-mobile/lib/shared/imageDimensions";
import { rememberDraftImage } from "./sentImageHandoff";
import { beginForegroundHandoff } from "./foreground-handoff";
import { openComposerMediaPicker, type ComposerMediaSource } from "./composerMediaLibrary";
import { uuidv4 } from "./uuid";
import { writeFileAtomically } from "./atomic-file";

export interface DraftComposerImageAttachment {
  readonly uploadFailure?: string;
  readonly id: string;
  readonly type: "image";
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly previewUri: string;
  readonly width?: number;
  readonly height?: number;
  readonly uploading?: boolean;
  readonly fileUri?: string;
  readonly dataUrl?: string;
  readonly contentDigest?: string;
  readonly uploadedAttachmentId?: string;
  readonly uploadEnvironmentId?: string;
}

export interface DraftComposerFileAttachment {
  readonly uploadFailure?: string;
  readonly id: string;
  readonly type: "file";
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly fileUri: string;
  readonly uploading?: boolean;
  readonly source?: { readonly _tag: "pasted-text" };
  readonly uploadedAttachmentId?: string;
  readonly uploadEnvironmentId?: string;
}

export async function createPastedTextComposerAttachment(input: {
  readonly text: string;
  readonly name: string;
  readonly maxBytes: number;
}): Promise<DraftComposerFileAttachment> {
  const bytes = new TextEncoder().encode(input.text).byteLength;
  if (bytes <= 0) {
    throw new Error(m(msg("Clipboard is empty.")));
  }
  if (bytes > input.maxBytes) {
    throw new Error(fileAttachmentTooLargeMessage(input.name, input.maxBytes, m));
  }

  const { Directory, File, Paths } = await import("expo-file-system");
  const directory = new Directory(Paths.document, COMPOSER_ATTACHMENT_DIRECTORY);
  directory.create({ idempotent: true, intermediates: true });
  const file = new File(directory, `${uuidv4()}-${input.name}`);
  await writeFileAtomically(file, input.text);
  return {
    id: uuidv4(),
    type: "file",
    name: input.name,
    mimeType: "text/plain;charset=utf-8",
    sizeBytes: bytes,
    fileUri: file.uri,
    source: { _tag: "pasted-text" },
  };
}

export type DraftComposerAttachment = DraftComposerImageAttachment | DraftComposerFileAttachment;

export function composerStripAttachments(
  attachments: ReadonlyArray<DraftComposerAttachment>,
): ReadonlyArray<DraftComposerAttachment> {
  return attachments.filter(
    (attachment) =>
      attachment.uploadFailure !== undefined ||
      attachment.mimeType.startsWith("audio/") ||
      attachment.type === "image" ||
      imageMimeType(attachment) !== null ||
      videoMimeType(attachment) !== null,
  );
}

export function isComposerImageAttachment(
  attachment: DraftComposerAttachment,
): attachment is DraftComposerImageAttachment {
  return (
    attachment.type === "image" ||
    (attachment.sizeBytes <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES &&
      imageMimeType(attachment) !== null)
  );
}

export type FileBackedComposerAttachment = DraftComposerAttachment & { readonly fileUri: string };

export function isFileBackedComposerAttachment(
  attachment: DraftComposerAttachment,
): attachment is FileBackedComposerAttachment {
  return attachment.fileUri !== undefined;
}

export function composerAttachmentInlineUri(
  attachment: DraftComposerAttachment | undefined,
): string | undefined {
  if (attachment === undefined || isFileBackedComposerAttachment(attachment)) return undefined;
  return attachment.type === "image" ? (attachment.dataUrl ?? attachment.previewUri) : undefined;
}

const OWNED_PASTED_IMAGE_DIRECTORY = "t3-composer-paste";
const ATTACHMENT_COPY_CHUNK_BYTES = 1024 * 1024;

function safeComposerAttachmentName(name: string): string {
  return name.replace(/[^\w. -]/g, "-") || "file";
}

export async function persistComposerAttachmentFile(
  uri: string,
  name: string,
  maxBytes?: number,
): Promise<string> {
  const { Directory, File, FileMode, Paths } = await import("expo-file-system");
  const directory = new Directory(Paths.document, COMPOSER_ATTACHMENT_DIRECTORY);
  directory.create({ idempotent: true, intermediates: true });
  const prefix = `${uuidv4()}-`;
  const nameBudget = 255 - prefix.length;
  const destination = new File(
    directory,
    prefix + safeComposerAttachmentName(name).slice(-nameBudget),
  );
  const source = new File(uri);
  const sourceSize = source.size;
  if (
    maxBytes !== undefined &&
    (sourceSize === null || (sourceSize === 0 && uri.startsWith("content:")))
  ) {
    destination.create();
    try {
      const reader = source.open(FileMode.ReadOnly);
      try {
        const writer = destination.open(FileMode.WriteOnly);
        try {
          let copiedBytes = 0;
          while (true) {
            const chunk = await reader.readBytes(
              Math.min(ATTACHMENT_COPY_CHUNK_BYTES, maxBytes - copiedBytes + 1),
            );
            if (chunk.byteLength === 0) {
              break;
            }
            copiedBytes += chunk.byteLength;
            if (copiedBytes > maxBytes) {
              throw new Error(fileAttachmentTooLargeMessage(name, maxBytes, m));
            }
            await writer.writeBytes(chunk);
          }
        } finally {
          writer.close();
        }
      } finally {
        reader.close();
      }
    } catch (error) {
      if (destination.exists) {
        destination.delete();
      }
      throw error;
    }
    return destination.uri;
  }

  if (maxBytes !== undefined && sourceSize !== null && sourceSize > maxBytes) {
    throw new Error(fileAttachmentTooLargeMessage(name, maxBytes, m));
  }
  try {
    await source.copy(destination);
  } catch (error) {
    try {
      if (destination.exists) {
        destination.delete();
      }
    } catch (cleanupError) {
      console.warn("[composer-attachments] could not remove a partial copy", cleanupError);
    }
    throw error;
  }
  const copiedSize = destination.size;
  if (maxBytes !== undefined && copiedSize !== null && copiedSize > maxBytes) {
    try {
      if (destination.exists) {
        destination.delete();
      }
    } catch (cleanupError) {
      console.warn("[composer-attachments] could not remove an oversized copy", cleanupError);
    }
    throw new Error(fileAttachmentTooLargeMessage(name, maxBytes, m));
  }
  return destination.uri;
}

export async function ownedComposerImageAttachment(input: {
  readonly fileUri: string;
  readonly name: string;
  readonly mimeType: string;
  readonly width?: number;
  readonly height?: number;
  readonly contentDigest?: string;
}): Promise<DraftComposerImageAttachment> {
  try {
    const { File } = await import("expo-file-system");
    const sizeBytes = new File(input.fileUri).size;
    if (sizeBytes === null || sizeBytes <= 0) {
      throw new Error(m(msg("''{name}'' is empty or could not be read.", { name: input.name })));
    }
    if (sizeBytes > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
      throw new Error(
        fileAttachmentTooLargeMessage(input.name, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES, m),
      );
    }
    const id = uuidv4();
    if (input.width !== undefined && input.height !== undefined) {
      rememberDraftImage(id, { uri: input.fileUri, width: input.width, height: input.height });
    }
    return {
      ...input,
      id,
      type: "image",
      sizeBytes,
      previewUri: input.fileUri,
    };
  } catch (error) {
    await removePersistedComposerAttachmentFile(input.fileUri);
    throw error;
  }
}

export async function removePersistedComposerAttachmentFile(uri: string): Promise<void> {
  try {
    const { File, Paths } = await import("expo-file-system");
    const ownedUri = resolveOwnedComposerAttachmentFileUri(uri, Paths.document.uri);
    if (ownedUri === null || isComposerAttachmentFileRetained(ownedUri)) {
      return;
    }
    const file = new File(ownedUri);
    if (file.exists) {
      file.delete();
    }
  } catch (error) {
    console.warn("[composer-attachments] could not remove local file", error);
  }
}

export async function createComposerFileAttachment(input: {
  readonly uri: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number | null;
  readonly maxBytes: number;
}): Promise<DraftComposerFileAttachment> {
  if (input.sizeBytes !== null && input.sizeBytes > input.maxBytes) {
    throw new Error(fileAttachmentTooLargeMessage(input.name, input.maxBytes, m));
  }
  const { File } = await import("expo-file-system");
  const fileUri = await persistComposerAttachmentFile(input.uri, input.name, input.maxBytes);
  try {
    const sizeBytes = new File(fileUri).size ?? input.sizeBytes ?? 0;
    if (sizeBytes <= 0) {
      throw new Error(m(msg("''{name}'' is empty or could not be read.", { name: input.name })));
    }
    if (sizeBytes > input.maxBytes) {
      throw new Error(fileAttachmentTooLargeMessage(input.name, input.maxBytes, m));
    }
    return {
      id: uuidv4(),
      type: "file",
      name: input.name,
      mimeType: input.mimeType,
      sizeBytes,
      fileUri,
    };
  } catch (error) {
    await removePersistedComposerAttachmentFile(fileUri);
    throw error;
  }
}

export async function pickComposerFiles(input: {
  readonly existingCount: number;
  readonly maxBytes?: number;
  readonly acceptSelection?: () => boolean;
}): Promise<{
  readonly files: ReadonlyArray<DraftComposerAttachment>;
  readonly error: string | null;
}> {
  const remainingSlots = PROVIDER_SEND_TURN_MAX_ATTACHMENTS - input.existingCount;
  if (remainingSlots <= 0) {
    return {
      files: [],
      error: m(
        msg("You can attach up to {max} files per message.", {
          max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
        }),
      ),
    };
  }

  const { getDocumentAsync } = await import("expo-document-picker");
  const endHandoff = beginForegroundHandoff();
  let result: DocumentPickerResult;
  try {
    result = await getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  } catch (cause) {
    return {
      files: [],
      error: errorDisplayMessage(cause, m) ?? m(msg("Could not open the file picker.")),
    };
  } finally {
    endHandoff();
  }
  if (result.canceled || input.acceptSelection?.() === false) {
    return { files: [], error: null };
  }

  const maxBytes = clampFileAttachmentUploadBytes(
    input.maxBytes ?? PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  );
  const attachments: DraftComposerAttachment[] = [];
  let error: string | null = null;
  let exceededAttachmentLimit = false;
  for (const file of result.assets) {
    if (attachments.length >= remainingSlots) {
      exceededAttachmentLimit = true;
      break;
    }
    const name = file.name.trim().length > 0 ? file.name : "file";
    try {
      const mimeType = imageMimeType({ name, mimeType: file.mimeType ?? "" });
      const attachment = await createComposerFileAttachment({
        uri: file.uri,
        name,
        mimeType: file.mimeType || "application/octet-stream",
        sizeBytes: file.size ?? null,
        maxBytes:
          mimeType === null ? maxBytes : MAX_IMAGE_SOURCE_BYTES,
      });
      if (mimeType === null) {
        attachments.push(attachment);
        continue;
      }
      const { File } = await import("expo-file-system");
      let fileUri = attachment.fileUri;
      try {
        const fitted = await fitComposerImageFile({ uri: fileUri, mimeType, sizeBytes: attachment.sizeBytes });
        if (fitted !== null) {
          try {
            fileUri = await persistComposerAttachmentFile(fitted.uri, name, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES);
          } finally {
            const temporary = new File(fitted.uri);
            if (temporary.exists) temporary.delete();
          }
          await removePersistedComposerAttachmentFile(attachment.fileUri);
        }
      } catch (cause) {
        await removePersistedComposerAttachmentFile(attachment.fileUri);
        throw cause;
      }
      attachments.push(await ownedComposerImageAttachment({ fileUri, name, mimeType }));
    } catch (cause) {
      error = errorDisplayMessage(cause, m) ?? m(msg("Could not read ''{name}''.", { name }));
    }
  }
  if (exceededAttachmentLimit) {
    error = m(
      msg("You can attach up to {max} files per message.", {
        max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
      }),
    );
  }
  return { files: attachments, error };
}

export async function pickComposerImages(input: { readonly existingCount: number }): Promise<{
  readonly images: ReadonlyArray<DraftComposerImageAttachment>;
  readonly error: string | null;
}> {
  const result = await pickComposerMedia(input);
  return {
    images: result.attachments.filter((attachment) => attachment.type === "image"),
    error: result.error,
  };
}

export async function pickComposerMedia(input: {
  readonly source?: ComposerMediaSource;
  readonly existingCount: number;
  readonly maxVideoBytes?: number;
  readonly acceptSelection?: () => boolean;
  readonly onImagesSelected?: (uris: readonly string[]) => void;
}): Promise<{
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly error: string | null;
}> {
  const remainingSlots = PROVIDER_SEND_TURN_MAX_ATTACHMENTS - input.existingCount;
  if (remainingSlots <= 0) {
    return {
      attachments: [],
      error: m(
        msg("You can attach up to {max} attachments per message.", {
          max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
        }),
      ),
    };
  }

  const source = input.source ?? "library";
  let result: Awaited<ReturnType<typeof openComposerMediaPicker>>;
  try {
    const picker = await import("expo-image-picker");
    if (input.acceptSelection?.() === false) return { attachments: [], error: null };
    result = await openComposerMediaPicker(picker, {
      source,
      allowVideos: input.maxVideoBytes !== undefined,
      selectionLimit: remainingSlots,
    });
  } catch (error) {
    return {
      attachments: [],
      error: source === "camera"
        ? m(msg("Could not open the camera. Check camera access in Settings or choose a photo from your library."))
        : errorDisplayMessage(error, m) ?? m(msg("Could not open the photo library.")),
    };
  }
  if (!result) {
    return {
      attachments: [],
      error: m(msg("Camera access was denied for this app. Open Settings to enable it.")),
    };
  }

  if (result.canceled || input.acceptSelection?.() === false) {
    return {
      attachments: [],
      error: null,
    };
  }

  if (input.onImagesSelected) {
    const selectedMediaUris = result.assets.slice(0, remainingSlots).flatMap((asset) => {
      const mimeType = asset.mimeType?.toLowerCase();
      if (asset.type === "video" || mimeType?.startsWith("video/")) {
        return input.maxVideoBytes !== undefined ? [""] : [];
      }
      return asset.type === "image" || mimeType?.startsWith("image/") ? [asset.uri] : [];
    });
    if (selectedMediaUris.length) input.onImagesSelected(selectedMediaUris);
  }

  const selectedAssets = result.assets.slice(0, remainingSlots);
  let error: string | null =
    result.assets.length > remainingSlots
      ? m(
          msg("You can attach up to {max} attachments per message.", {
            max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
          }),
        )
      : null;

  const { File } = await import("expo-file-system");
  const processed = await Promise.all(
    selectedAssets.map(async (asset): Promise<{ attachment?: DraftComposerAttachment; error?: string }> => {
      const mimeType = asset.mimeType?.trim().toLowerCase();
      if (asset.type === "video" || mimeType?.startsWith("video/")) {
        if (input.maxVideoBytes === undefined) {
          return { error: m(msg("Video attachments are unavailable here.")) };
        }
        try {
          const file = new File(asset.uri);
          const fileMimeType = videoMimeType({ name: file.name, mimeType: file.type ?? "" });
          let name = asset.fileName?.trim() || file.name || "video";
          const extension = file.name.match(/\.[^.]+$/)?.[0];
          if (fileMimeType && extension && !videoMimeType({ name, mimeType: "" })) name += extension;
          const attachment = await createComposerFileAttachment({
            uri: asset.uri,
            name,
            mimeType: videoMimeType({ name, mimeType: mimeType ?? "" }) ?? fileMimeType ??
              (mimeType || file.type || "application/octet-stream"),
            sizeBytes: asset.fileSize ?? null,
            maxBytes: clampFileAttachmentUploadBytes(input.maxVideoBytes),
          });
          return { attachment };
        } catch (cause) {
          return {
            error:
              errorDisplayMessage(cause, m) ??
              m(msg("Could not read ''{name}''.", { name: asset.fileName ?? "video" })),
          };
        }
      }
      if (asset.type !== "image" && !mimeType?.startsWith("image/")) {
        return { error: m(msg("Unsupported file type for ''{name}''.", { name: asset.fileName ?? "image" })) };
      }

      const name = asset.fileName?.trim() || "image";
      let sourceBytes: number | null = asset.fileSize ?? null;
      let supportedMimeType = imageMimeType({ name, mimeType: mimeType ?? "" });
      try {
        const file = new File(asset.uri);
        sourceBytes = file.size ?? sourceBytes;
        supportedMimeType ??= imageMimeType({ name: file.name, mimeType: mimeType || file.type || "" });
      } catch {
        sourceBytes = asset.fileSize ?? null;
      }
      const originalMimeType =
        sourceBytes !== null &&
        sourceBytes > 0 &&
        sourceBytes <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
          ? supportedMimeType
          : null;

      let image: {
        mimeType: string;
        name: string;
        uri: string;
        sizeBytes: number;
        width?: number;
        height?: number;
        temporaryUri?: string;
      };
      try {
        if ((sourceBytes ?? 0) > MAX_IMAGE_SOURCE_BYTES ||
          (originalMimeType === null && asset.width * asset.height > MAX_IMAGE_SOURCE_PIXELS)) {
          throw new Error("The photo is too large to process.");
        }
        if (originalMimeType !== null) {
          const fitted = await fitComposerImageFile({
            uri: asset.uri,
            mimeType: originalMimeType,
            width: asset.width,
            height: asset.height,
          });
          const width = fitted?.width ?? (asset.width > 0 ? asset.width : undefined);
          const height = fitted?.height ?? (asset.height > 0 ? asset.height : undefined);
          image = {
            mimeType: originalMimeType,
            name,
            uri: fitted?.uri ?? asset.uri,
            sizeBytes: fitted?.sizeBytes ?? sourceBytes ?? 0,
            ...(width !== undefined && height !== undefined && { width, height }),
            ...(fitted !== null && { temporaryUri: fitted.uri }),
          };
        } else {
          const rendered = await renderPhotoFile(asset.uri);
          image = {
            mimeType: "image/jpeg",
            name: /\.jpe?g$/i.test(name) ? name : `${name.replace(/\.[^.]+$/, "")}.jpg`,
            uri: rendered.uri,
            sizeBytes: rendered.sizeBytes,
            width: rendered.width,
            height: rendered.height,
            temporaryUri: rendered.uri,
          };
        }
      } catch {
        return { error: m(msg("Failed to read ''{name}''.", { name })) };
      }

      try {
        if (image.sizeBytes <= 0 || image.sizeBytes > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
          return { error: m(msg("''{name}'' exceeds the 10 MB attachment limit.", { name })) };
        }
        const fileUri = await persistComposerAttachmentFile(
          image.uri,
          image.name,
          PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
        );
        const attachment = await ownedComposerImageAttachment({
          fileUri,
          name: image.name,
          mimeType: image.mimeType,
          width: image.width,
          height: image.height,
        });
        return { attachment };
      } catch (cause) {
        return { error: errorDisplayMessage(cause, m) ?? m(msg("Failed to read ''{name}''.", { name })) };
      } finally {
        if (image.temporaryUri) {
          try {
            const temp = new File(image.temporaryUri);
            if (temp.exists) temp.delete();
          } catch {}
        }
      }
    }),
  );

  const attachments: DraftComposerAttachment[] = [];
  for (const outcome of processed) {
    if (outcome.attachment) attachments.push(outcome.attachment);
    if (outcome.error) error = outcome.error;
  }

  return {
    attachments,
    error,
  };
}

function mimeTypeFromUri(uri: string): string {
  const ext = uri.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "heic":
      return "image/heic";
    default:
      return "image/png";
  }
}

const FAST_DIGEST_SAMPLE_BYTES = 64 * 1024;

async function fastFileContentDigest(uri: string, sizeBytes: number): Promise<string> {
  const [{ File, FileMode }, { CryptoDigestAlgorithm, digest }] = await Promise.all([
    import("expo-file-system"),
    import("expo-crypto"),
  ]);
  const file = new File(uri);
  const reader = file.open(FileMode.ReadOnly);
  let sample: Uint8Array<ArrayBuffer>;
  try {
    const head = await reader.readBytes(FAST_DIGEST_SAMPLE_BYTES);
    const sizeHeader = new TextEncoder().encode(`v1:${sizeBytes}:`);
    sample = new Uint8Array(new ArrayBuffer(sizeHeader.byteLength + head.byteLength));
    sample.set(sizeHeader, 0);
    sample.set(head, sizeHeader.byteLength);
  } finally {
    reader.close();
  }
  const hashBuffer = await digest(CryptoDigestAlgorithm.SHA256, sample);
  return Array.from(new Uint8Array(hashBuffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isOwnedPastedImageUri(uri: string): boolean {
  try {
    const url = new URL(uri);
    if (url.protocol !== "file:") {
      return false;
    }
    const segments = url.pathname.split("/").filter(Boolean);
    return segments.at(-2) === OWNED_PASTED_IMAGE_DIRECTORY;
  } catch {
    return false;
  }
}

async function processPastedImageUri(input: {
  readonly uri: string;
  readonly originalName?: string;
}): Promise<{ readonly attachment?: DraftComposerImageAttachment; readonly error?: string }> {
  const { File } = await import("expo-file-system");
  const { uri, originalName } = input;
  const temporaryUris = isOwnedPastedImageUri(uri) ? [uri] : [];
  try {
    const file = new File(uri);
    const reportedMimeType = file.type;
    const header = await readImageHeaderBytes(uri);
    const headerMime = header ? imageMimeTypeFromBytes(header) : null;
    const headerDimensions = header ? readImageDimensions(header) : null;
    const sourceMimeType =
      originalName !== undefined
        ? (headerMime ?? "image/*")
        : headerMime ??
          (reportedMimeType?.startsWith("image/") ? reportedMimeType : mimeTypeFromUri(uri));
    let mimeType = isProviderSendTurnSupportedImageMimeType(sourceMimeType)
      ? sourceMimeType
      : "image/jpeg";
    if ((file.size ?? 0) > MAX_IMAGE_SOURCE_BYTES ||
      (headerDimensions && headerDimensions.width * headerDimensions.height > MAX_IMAGE_SOURCE_PIXELS &&
        (mimeType !== sourceMimeType || (file.size ?? 0) > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES))) {
      throw new Error("The pasted image is too large to process.");
    }
    const rendered = mimeType === sourceMimeType ? null : await renderPhotoFile(uri);
    if (rendered !== null) temporaryUris.push(rendered.uri);
    const fitted =
      rendered ??
      (await fitComposerImageFile({
        uri,
        mimeType,
        width: headerDimensions?.width,
        height: headerDimensions?.height,
      }));
    if (fitted !== null && fitted !== rendered) temporaryUris.push(fitted.uri);
    let sourceUri = fitted?.uri ?? uri;
    let sizeBytes = fitted?.sizeBytes ?? file.size ?? 0;
    let width = fitted?.width ?? headerDimensions?.width;
    let height = fitted?.height ?? headerDimensions?.height;
    if (rendered === null && sizeBytes > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
      const jpeg = await renderPhotoFile(uri);
      temporaryUris.push(jpeg.uri);
      mimeType = "image/jpeg";
      sourceUri = jpeg.uri;
      sizeBytes = jpeg.sizeBytes;
      width = jpeg.width;
      height = jpeg.height;
    }
    if (sizeBytes <= 0 || sizeBytes > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
      return {
        error:
          sizeBytes > 0
            ? m(msg("A pasted image exceeds the 10 MB attachment limit."))
            : m(msg("Could not read a pasted image.")),
      };
    }
    const extension = mimeType.split("/")[1] ?? "png";
    const name = originalName
      ? mimeType === sourceMimeType
        ? originalName
        : `${originalName.replace(/\.[^.]+$/, "")}.${extension}`
      : `pasted-image.${extension}`;
    const [contentDigest, fileUri] = await Promise.all([
      fastFileContentDigest(sourceUri, sizeBytes),
      persistComposerAttachmentFile(sourceUri, name, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES),
    ]);
    const attachment = await ownedComposerImageAttachment({
      fileUri,
      name,
      mimeType,
      width,
      height,
      contentDigest,
    });
    return { attachment };
  } catch (cause) {
    console.warn("Failed to read pasted image", uri, cause);
    return { error: m(msg("Could not read a pasted image.")) };
  } finally {
    for (const temporaryUri of temporaryUris) {
      try {
        const temp = new File(temporaryUri);
        if (temp.exists) temp.delete();
      } catch (error) {
        console.warn("Failed to remove temporary pasted image", temporaryUri, error);
      }
    }
  }
}

export async function convertPastedImagesToAttachments(input: {
  readonly uris: ReadonlyArray<string>;
  readonly existingCount?: number;
  readonly previewNames?: ReadonlyArray<string>;
}): Promise<{
  readonly attachments: ReadonlyArray<DraftComposerImageAttachment>;
  readonly error: string | null;
}> {
  const remainingSlots =
    input.existingCount === undefined
      ? Number.POSITIVE_INFINITY
      : Math.max(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS - input.existingCount);
  const { File } = await import("expo-file-system");
  const eligible = input.uris.slice(0, remainingSlots);
  const overflow = input.uris.slice(remainingSlots);
  const outcomes = await Promise.all(
    eligible.map((uri, index) =>
      processPastedImageUri({ uri, originalName: input.previewNames?.[index] }),
    ),
  );
  for (const uri of overflow) {
    if (!isOwnedPastedImageUri(uri)) continue;
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {}
  }
  const attachments: DraftComposerImageAttachment[] = [];
  let error: string | null = null;
  for (const outcome of outcomes) {
    if (outcome.attachment) attachments.push(outcome.attachment);
    if (outcome.error) error = outcome.error;
  }
  return { attachments, error };
}

export async function convertPastedMediaToAttachments(input: {
  readonly uris: ReadonlyArray<string>;
  readonly existingCount?: number;
  readonly maxVideoBytes?: number;
  readonly previewNames?: ReadonlyArray<string>;
}): Promise<{
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly error: string | null;
}> {
  const remainingSlots =
    input.existingCount === undefined
      ? Number.POSITIVE_INFINITY
      : Math.max(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS - input.existingCount);
  const { File } = await import("expo-file-system");
  const eligible = input.uris.slice(0, remainingSlots);
  const overflow = input.uris.slice(remainingSlots);
  const outcomes = await Promise.all(
    eligible.map(async (uri, index): Promise<{ readonly attachment?: DraftComposerAttachment; readonly error?: string }> => {
      const file = new File(uri);
      const originalName = input.previewNames?.[index];
      const detectedVideoMime = videoMimeType({
        name: originalName || file.name || uri,
        mimeType: file.type ?? "",
      });
      if (detectedVideoMime !== null) {
        const temporary = isOwnedPastedImageUri(uri);
        try {
          if (input.maxVideoBytes === undefined) {
            return { error: m(msg("Video attachments are unavailable here.")) };
          }
          const name = originalName || file.name || `pasted-video.${detectedVideoMime.split("/")[1] ?? "mp4"}`;
          const attachment = await createComposerFileAttachment({
            uri,
            name,
            mimeType: detectedVideoMime,
            sizeBytes: file.size,
            maxBytes: clampFileAttachmentUploadBytes(input.maxVideoBytes),
          });
          return { attachment };
        } catch (cause) {
          return {
            error: errorDisplayMessage(cause, m) ?? m(msg("Could not read a pasted video.")),
          };
        } finally {
          if (temporary) {
            try {
              if (file.exists) file.delete();
            } catch {}
          }
        }
      }
      return processPastedImageUri({ uri, originalName });
    }),
  );
  for (const uri of overflow) {
    if (!isOwnedPastedImageUri(uri)) continue;
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {}
  }
  const attachments: DraftComposerAttachment[] = [];
  let error: string | null = null;
  for (const outcome of outcomes) {
    if (outcome.attachment) attachments.push(outcome.attachment);
    if (outcome.error) error = outcome.error;
  }
  return { attachments, error };
}
