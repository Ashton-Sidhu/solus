import { Directory, File, Paths } from "expo-file-system";
import type { PickedFile } from "@solus-mobile/features/conversation/lib/attachments";
import {
  isFileBackedComposerAttachment,
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
} from "../../lib/composerImages";
import { rememberDraftImage } from "../../lib/sentImageHandoff";

export async function takeComposerMedia(
  attachments: readonly DraftComposerAttachment[],
  isCurrent: () => boolean,
): Promise<PickedFile[]> {
  const destination = new Directory(Paths.cache, "solus-composer-media");
  const files: PickedFile[] = [];
  const digests = new Set<string>();
  let transferred = false;
  try {
    const candidates: Array<{
      attachment: DraftComposerAttachment & { readonly fileUri: string };
      draftAttachmentId: string;
    }> = [];
    for (const attachment of attachments) {
      if (!isCurrent()) break;
      if (!isFileBackedComposerAttachment(attachment)) continue;
      const digest = attachment.type === "image" ? attachment.contentDigest : undefined;
      if (digest && digests.has(digest)) continue;
      if (digest) digests.add(digest);
      candidates.push({
        attachment,
        draftAttachmentId: digest ? `paste-${digest}` : attachment.id,
      });
    }
    if (candidates.length > 0 && isCurrent()) {
      destination.create({ idempotent: true, intermediates: true });
      const moved = await Promise.all(
        candidates.map(async ({ attachment, draftAttachmentId }) => {
          const source = new File(attachment.fileUri);
          const target = new File(destination, source.name);
          await source.move(target);
          const width = attachment.type === "image" ? attachment.width : undefined;
          const height = attachment.type === "image" ? attachment.height : undefined;
          if (width !== undefined && height !== undefined) {
            rememberDraftImage(draftAttachmentId, { uri: target.uri, width, height });
          }
          return {
            draftAttachmentId,
            uri: target.uri,
            name: attachment.name,
            mimeType: attachment.mimeType,
            size: attachment.sizeBytes,
            ...(width !== undefined && height !== undefined && { width, height }),
          } satisfies PickedFile;
        }),
      );
      files.push(...moved);
    }
    transferred = isCurrent();
  } finally {
    await Promise.all(attachments.flatMap((attachment) =>
      attachment.fileUri ? [removePersistedComposerAttachmentFile(attachment.fileUri)] : [],
    ));
    if (!transferred || !isCurrent()) {
      for (const { uri } of files) {
        const file = new File(uri);
        if (file.exists) file.delete();
      }
      files.length = 0;
    }
  }
  return files;
}
