import { MAX_IMAGE_SOURCE_BYTES } from "@solus/client-core/image-attachments";
import { imageMimeTypeFromBytes } from "@solus/contracts/media-types";
import { fitComposerImageFile, readImageHeaderBytes } from "./composerImageFit";
import { File, Paths } from "expo-file-system";
import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@solus-mobile/lib/client/contracts/chatAttachment";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";
import { estimateBase64ByteSize } from "./base64";
import { ownedComposerImageAttachment, persistComposerAttachmentFile } from "./composerImages";
import { resolveOwnedComposerAttachmentFileUri } from "./composerAttachmentFiles";
import { uuidv4 } from "./uuid";

export function canReadDraftImage(uri: string): boolean {
  return /^(?:file:|content:|data:image\/)/i.test(uri);
}

export async function readDraftImage(uri: string, mimeType?: string): Promise<string> {
  if (/^data:image\/[\w.+-]+;base64,/i.test(uri)) return uri;
  if (!/^(file|content):/i.test(uri)) throw new Error("Could not load the image.");
  const localUri = resolveOwnedComposerAttachmentFileUri(uri, Paths.document.uri) ?? uri;
  const file = new File(localUri);
  if (file.size > MAX_IMAGE_SOURCE_BYTES) throw new Error("The image is too large to edit.");
  const header = mimeType ? null : await readImageHeaderBytes(localUri, 12);
  const type = mimeType ?? (header && imageMimeTypeFromBytes(header)) ?? file.type;
  return `data:${type};base64,${await file.base64()}`;
}

export async function prepareEditedDraftImage(name: string, base64: string) {
  const size = estimateBase64ByteSize(base64);
  if (!base64.startsWith("iVBORw0KGgo") || !size) {
    throw new Error(m(msg("Could not save the edited image.")));
  }
  const pngName = `${name.replace(/\.[^.]+$/, "")}.png`;
  const temporary = new File(Paths.cache, `draft-image-${uuidv4()}.png`);
  let rendered: File | undefined;
  try {
    if (size > MAX_IMAGE_SOURCE_BYTES) {
      throw new Error(m(msg("The edited image exceeds the 10 MB attachment limit.")));
    }
    temporary.create();
    await temporary.write(base64, { encoding: "base64" });
    const fitted = await fitComposerImageFile({ uri: temporary.uri, mimeType: "image/png", sizeBytes: size });
    if (fitted) rendered = new File(fitted.uri);
    const fileUri = await persistComposerAttachmentFile(rendered?.uri ?? temporary.uri, pngName, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES);
    return await ownedComposerImageAttachment({ fileUri, name: pngName, mimeType: "image/png" });
  } finally {
    if (rendered?.exists) rendered.delete();
    if (temporary.exists) temporary.delete();
  }
}
