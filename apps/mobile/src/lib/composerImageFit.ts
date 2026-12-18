import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@solus-mobile/lib/client/contracts/chatAttachment";
import { fitImageAttachmentSize, MAX_IMAGE_SOURCE_PIXELS } from "@solus/client-core/image-attachments";
import type { DevicePreferences } from "@solus-mobile/features/preferences/device-preferences";
import { resizeImageAttachmentsPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { downscalableImageMimeType } from "@solus-mobile/lib/client/imageAttachmentSize";
import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
} from "@solus-mobile/lib/shared/imageDimensions";
import { estimateBase64ByteSize } from "./base64";

let devicePreferences: DevicePreferences | undefined;

export function configureComposerImages(preferences: DevicePreferences) {
  devicePreferences = preferences;
}

function resizeImagesEnabled() {
  return devicePreferences?.get(resizeImageAttachmentsPreference) ?? true;
}

const PHOTO_JPEG_QUALITY = 0.85;
const MAX_BYTE_LIMIT_SHRINKS = 3;

function shrinkToByteLimit(
  size: { readonly width: number; readonly height: number },
  bytes: number,
): { width: number; height: number } | null {
  if (bytes <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return null;
  const scale = Math.sqrt(PROVIDER_SEND_TURN_MAX_IMAGE_BYTES / bytes) * 0.9;
  const next = {
    width: Math.max(1, Math.floor(size.width * scale)),
    height: Math.max(1, Math.floor(size.height * scale)),
  };
  return next.width < size.width || next.height < size.height ? next : null;
}

export async function readImageHeaderBytes(
  uri: string,
  maxBytes = IMAGE_DIMENSIONS_HEADER_BYTES,
): Promise<Uint8Array | null> {
  try {
    const { File, FileMode } = await import("expo-file-system");
    const file = new File(uri);
    const reader = file.open(FileMode.ReadOnly);
    try {
      return await reader.readBytes(maxBytes);
    } finally {
      reader.close();
    }
  } catch {
    return null;
  }
}

let pendingRender = Promise.resolve();

export function renderPhotoFile(uri: string, format: "jpeg" | "png" = "jpeg", resize = resizeImagesEnabled()) {
  const render = pendingRender.then(() => encodePhotoFile(uri, format, resize));
  pendingRender = render.then(() => undefined, () => undefined);
  return render;
}

async function encodePhotoFile(
  uri: string,
  format: "jpeg" | "png",
  resize: boolean,
): Promise<{ uri: string; width: number; height: number; sizeBytes: number }> {
  const [{ ImageManipulator, SaveFormat }, { File }] = await Promise.all([
    import("expo-image-manipulator"),
    import("expo-file-system"),
  ]);
  let image = await ImageManipulator.manipulate(uri).renderAsync();
  try {
    if (image.width * image.height > MAX_IMAGE_SOURCE_PIXELS) throw new Error("The image is too large to process.");
    let size = fitImageAttachmentSize(image, resize);
    for (let shrinks = 0; ; shrinks += 1) {
      if (size !== null) {
        const resized = await ImageManipulator.manipulate(image).resize(size).renderAsync();
        image.release();
        image = resized;
      }
      const saved = await image.saveAsync({
        format: format === "png" ? SaveFormat.PNG : SaveFormat.JPEG,
        compress: PHOTO_JPEG_QUALITY,
        base64: false,
      });
      const sizeBytes = new File(saved.uri).size ?? 0;
      if (sizeBytes <= 0) {
        throw new Error("The rendered photo has no bytes.");
      }
      size = shrinks < MAX_BYTE_LIMIT_SHRINKS ? shrinkToByteLimit(image, sizeBytes) : null;
      if (size === null) {
        return { uri: saved.uri, width: image.width, height: image.height, sizeBytes };
      }
      try {
        const discarded = new File(saved.uri);
        if (discarded.exists) discarded.delete();
      } catch (error) {
        console.warn("[composer-images] could not remove discarded render", error);
      }
    }
  } finally {
    image.release();
  }
}

export async function fitComposerImageFile(image: {
  readonly uri: string;
  readonly mimeType: string;
  readonly sizeBytes?: number;
  readonly width?: number | null;
  readonly height?: number | null;
}): Promise<{ uri: string; width: number; height: number; sizeBytes: number } | null> {
  const mimeType = downscalableImageMimeType(image.mimeType);
  if (mimeType === null) return null;
  try {
    let dimensions =
      image.width != null &&
      image.width > 0 &&
      image.height != null &&
      image.height > 0
        ? { width: image.width, height: image.height }
        : null;
    if (dimensions === null) {
      const header = await readImageHeaderBytes(image.uri, IMAGE_DIMENSIONS_HEADER_BYTES);
      dimensions = header ? readImageDimensions(header) : null;
    }
    if (!dimensions || dimensions.width * dimensions.height > MAX_IMAGE_SOURCE_PIXELS) return null;
    if (!fitImageAttachmentSize(dimensions, resizeImagesEnabled()) && (image.sizeBytes ?? 0) <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return null;
    return await renderPhotoFile(image.uri, mimeType === "image/png" ? "png" : "jpeg");
  } catch (error) {
    console.warn("[composer-images] could not scale an oversized image", error);
    return null;
  }
}

export async function renderPhoto(
  uri: string,
  format: "jpeg" | "png" = "jpeg",
): Promise<{ base64: string; uri: string }> {
  const { ImageManipulator, SaveFormat } = await import("expo-image-manipulator");
  let image = await ImageManipulator.manipulate(uri).renderAsync();
  try {
    if (image.width * image.height > MAX_IMAGE_SOURCE_PIXELS) throw new Error("The image is too large to process.");
    let size = fitImageAttachmentSize(image, resizeImagesEnabled());
    for (let shrinks = 0; ; shrinks += 1) {
      if (size !== null) {
        const resized = await ImageManipulator.manipulate(image).resize(size).renderAsync();
        image.release();
        image = resized;
      }
      const saved = await image.saveAsync({
        format: format === "png" ? SaveFormat.PNG : SaveFormat.JPEG,
        compress: PHOTO_JPEG_QUALITY,
        base64: true,
      });
      if (!saved.base64) {
        throw new Error("The rendered photo has no bytes.");
      }
      size =
        shrinks < MAX_BYTE_LIMIT_SHRINKS
          ? shrinkToByteLimit(image, estimateBase64ByteSize(saved.base64))
          : null;
      if (size === null) return { base64: saved.base64, uri: saved.uri };
      try {
        const { File } = await import("expo-file-system");
        const discarded = new File(saved.uri);
        if (discarded.exists) discarded.delete();
      } catch (error) {
        console.warn("[composer-images] could not remove discarded render", error);
      }
    }
  } finally {
    image.release();
  }
}

export async function fitComposerImage(image: {
  readonly uri: string;
  readonly mimeType: string;
  readonly base64: string;
}): Promise<{ base64: string; uri: string } | null> {
  const mimeType = downscalableImageMimeType(image.mimeType);
  if (mimeType === null) return null;
  try {
    const header = atob(image.base64.slice(0, Math.ceil(IMAGE_DIMENSIONS_HEADER_BYTES / 3) * 4));
    const bytes = new Uint8Array(header.length);
    for (let index = 0; index < header.length; index += 1) bytes[index] = header.charCodeAt(index);
    const dimensions = readImageDimensions(bytes);
    if (!dimensions || dimensions.width * dimensions.height > MAX_IMAGE_SOURCE_PIXELS) return null;
    if (!fitImageAttachmentSize(dimensions, resizeImagesEnabled()) && estimateBase64ByteSize(image.base64) <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return null;
    return await renderPhoto(image.uri, mimeType === "image/png" ? "png" : "jpeg");
  } catch (error) {
    console.warn("[composer-images] could not scale an oversized image", error);
    return null;
  }
}
