import { draftWithUnsentRemarks } from "@solus/contracts/question-answer";
import { appendComposerDraftAttachments, getComposerDraftSnapshot, setComposerDraftText } from "./composer-drafts";

export function returnUnsentAnswer(
  composerKey: string,
  remarks: readonly string[],
  attachmentDraftKeys: readonly string[],
): number {
  setComposerDraftText(composerKey, draftWithUnsentRemarks(getComposerDraftSnapshot(composerKey).text, remarks));
  return appendComposerDraftAttachments(
    composerKey,
    attachmentDraftKeys.flatMap((draftKey) => getComposerDraftSnapshot(draftKey).attachments),
  );
}
