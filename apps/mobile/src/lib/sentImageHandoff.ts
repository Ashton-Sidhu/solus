export interface SentImageHandoff {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
}


const MAX_ENTRIES = 64;
const images = new Map<string, SentImageHandoff>();

function remember(key: string, image: SentImageHandoff) {
  if (!Number.isFinite(image.width) || image.width <= 0 || !Number.isFinite(image.height) || image.height <= 0) return;
  images.delete(key);
  images.set(key, image);
  if (images.size > MAX_ENTRIES) images.delete(images.keys().next().value!);
}

export function rememberDraftImage(attachmentId: string, image: SentImageHandoff): void {
  remember(`draft:${attachmentId}`, image);
}

export function loadedDraftImage(attachmentId: string): SentImageHandoff | undefined {
  return images.get(`draft:${attachmentId}`);
}

export function rememberSentImage(messageId: string, index: number, image: SentImageHandoff): void {
  remember(`message:${messageId}:${index}`, image);
}

export function sentImageHandoff(
  messageId: string,
  index: number,
  draftAttachmentId?: string,
): SentImageHandoff | undefined {
  return (
    images.get(`message:${messageId}:${index}`) ??
    (draftAttachmentId === undefined ? undefined : images.get(`draft:${draftAttachmentId}`))
  );
}
