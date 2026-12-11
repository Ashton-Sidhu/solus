import type { BrowserCaptureChatRef } from "@solus/contracts/browser-types";
import { downloadAttachmentForPreview } from "../../lib/attachmentDownload";
import {
  persistComposerAttachmentFile,
  removePersistedComposerAttachmentFile,
} from "../../lib/composerImages";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { startComposerDraftOperation } from "../threads/composer-drafts";
import {
  appendComposerDraftAttachments,
  getComposerDraftSnapshot,
} from "../threads/composer-drafts";
import { attachmentUrl } from "./attachment-resource";
import { solus } from "../../runtime";
import { uploadAttachmentId } from "../threads/upload-attachment-id";

export async function attachBrowserCapture(
  hostId: string,
  sessionId: string,
  capture: { assetId: string; chat?: BrowserCaptureChatRef },
): Promise<void> {
  if (capture.chat?.sessionId !== sessionId) throw new Error("This capture belongs to another chat.");
  const environmentId = hostId;
  const connection = solus.connections.connection(hostId);
  const canRead = () =>
    connection?.state.readiness === "ready" && solus.connections.may(hostId, "host.files.read");
  if (!connection || !canRead()) throw new Error("This connection cannot read the saved capture.");
  const generation = connection.state.sessionGeneration;
  const accountScope = solus.sessionCache.scope();
  const draftKey = scopedThreadKey(environmentId, sessionId);
  const id = `browser-capture:${capture.assetId}`;
  const { signal, finish } = startComposerDraftOperation(draftKey);
  const isCurrent = () => !signal.aborted
    && solus.connections.connection(hostId) === connection
    && canRead()
    && connection.state.sessionGeneration === generation
    && solus.sessionCache.scope() === accountScope;
  let localFile: string | undefined;
  try {
    if (!isCurrent() || getComposerDraftSnapshot(draftKey).attachments.some((item) => item.id === id)) return;
    const staged = await connection.api.browserAttachCapture(sessionId, capture.assetId, capture.chat.token);
    if (!isCurrent()) return;
    const uploadedAttachmentId = uploadAttachmentId(sessionId, staged.hostPath);
    const url = await attachmentUrl(environmentId, uploadedAttachmentId, staged.name);
    if (!isCurrent()) return;
    if (!url) throw new Error("The host could not open the saved capture.");
    const cached = await downloadAttachmentForPreview({ url, attachment: staged, signal });
    if (!cached) return;
    try {
      if (!isCurrent()) return;
      localFile = await persistComposerAttachmentFile(cached.uri, staged.name, staged.size);
    } finally {
      cached.dispose();
    }
    if (!isCurrent()) return;
    const fields = {
      id,
      name: staged.name,
      mimeType: staged.mimeType,
      sizeBytes: staged.size,
      fileUri: localFile,
      uploadedAttachmentId,
      uploadEnvironmentId: environmentId,
    };
    const rejected = appendComposerDraftAttachments(draftKey, [
      staged.mimeType === "image/png"
        ? { ...fields, type: "image", previewUri: localFile, contentDigest: capture.assetId }
        : { ...fields, type: "file" },
    ]);
    if (rejected) throw new Error("This draft has reached its attachment limit.");
    if (getComposerDraftSnapshot(draftKey).attachments.some((item) => item.fileUri === localFile)) {
      localFile = undefined;
    }
  } finally {
    finish();
    if (localFile) await removePersistedComposerAttachmentFile(localFile);
  }
}
