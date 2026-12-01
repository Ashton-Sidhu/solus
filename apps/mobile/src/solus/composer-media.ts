import { Directory, File, Paths } from "expo-file-system";
import type { PickedFile } from "@solus-mobile/features/conversation/lib/attachments";
import {
  isFileBackedComposerAttachment,
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
} from "../lib/composerImages";

/** The T3 draft store owns files in Documents. The Solus upload controller takes cache files. */
export async function takeComposerMedia(
  attachments: readonly DraftComposerAttachment[],
  isCurrent: () => boolean,
): Promise<PickedFile[]> {
  const destination = new Directory(Paths.cache, "solus-composer-media");
  const files: PickedFile[] = [];
  const digests = new Set<string>();
  let transferred = false;
  try {
    for (const attachment of attachments) {
      if (!isCurrent()) break;
      if (!isFileBackedComposerAttachment(attachment)) continue;
      const digest = attachment.type === "image" ? attachment.contentDigest : undefined;
      if (digest && digests.has(digest)) continue;
      if (digest) digests.add(digest);
      destination.create({ idempotent: true, intermediates: true });
      const source = new File(attachment.fileUri);
      const target = new File(destination, source.name);
      await source.move(target);
      files.push({
        draftAttachmentId: digest ? `paste-${digest}` : attachment.id,
        uri: target.uri,
        name: attachment.name,
        mimeType: attachment.mimeType,
        size: attachment.sizeBytes,
      });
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
