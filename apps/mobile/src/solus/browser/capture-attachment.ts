import type { BrowserCaptureChatRef } from "@solus/contracts/browser-types";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { downloadAttachmentForPreview } from "../../lib/attachmentDownload";
import {
  persistComposerAttachmentFile,
  removePersistedComposerAttachmentFile,
} from "../../lib/composerImages";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { startComposerDraftOperation } from "../../state/composerDraftOperations";
import { fileAccountScope, mobileHost } from "../../state/mobile-host";
import {
  appendComposerDraftAttachments,
  getComposerDraftSnapshot,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { attachmentUrl } from "../attachment-resource";
import { uploadAttachmentId } from "../upload-attachment-id";

export async function attachBrowserCapture(
  hostId: string,
  sessionId: string,
  capture: { assetId: string; chat?: BrowserCaptureChatRef },
): Promise<void> {
  if (capture.chat?.sessionId !== sessionId) throw new Error("This capture belongs to another chat.");
  const environmentId = EnvironmentId.make(hostId);
  const hostAtom = mobileHost(environmentId);
  const host = appAtomRegistry.get(hostAtom);
  const account = appAtomRegistry.get(fileAccountScope);
  if (!host?.canReadFiles) throw new Error("This connection cannot read the saved capture.");
  const draftKey = scopedThreadKey(environmentId, ThreadId.make(sessionId));
  const id = `browser-capture:${capture.assetId}`;
  const { signal, finish } = startComposerDraftOperation(draftKey);
  const isCurrent = () => !signal.aborted
    && appAtomRegistry.get(hostAtom) === host
    && appAtomRegistry.get(fileAccountScope) === account;
  let localFile: string | undefined;
  try {
    await waitForComposerDraftsLoaded();
    if (!isCurrent() || getComposerDraftSnapshot(draftKey).attachments.some((item) => item.id === id)) return;
    const staged = await host.api.browserAttachCapture(sessionId, capture.assetId, capture.chat.token);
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
