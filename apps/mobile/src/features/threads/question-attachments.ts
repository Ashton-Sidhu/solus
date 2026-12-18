import type { ComposerMediaSource } from "../../lib/composerMediaLibrary";
import { QuestionAttachmentPreparations } from "@solus-mobile/features/composer/question-attachments";
import {
  convertPastedImagesToAttachments,
  pickComposerFiles,
  pickComposerMedia,
  type DraftComposerAttachment,
} from "../../lib/composerImages";
import { getComposerDraftSnapshot, releaseUnusedComposerAttachmentFiles } from "./composer-drafts";

export const questionAttachmentPreparations = new QuestionAttachmentPreparations();

interface QuestionAttachmentScope {
  readonly draftKey: string;
  readonly isActive: () => boolean;
  readonly append: (attachments: ReadonlyArray<DraftComposerAttachment>) => number;
}

export interface QuestionAttachmentResult {
  readonly error: string | null;
  readonly rejected: number;
}

async function prepareQuestionAttachments(
  scope: QuestionAttachmentScope,
  prepare: () => Promise<{ attachments: ReadonlyArray<DraftComposerAttachment>; error: string | null }>,
): Promise<QuestionAttachmentResult> {
  const finish = questionAttachmentPreparations.start(scope.draftKey);
  try {
    const result = await prepare();
    if (!scope.isActive()) {
      await releaseUnusedComposerAttachmentFiles(result.attachments);
      return { error: null, rejected: 0 };
    }
    return { error: result.error, rejected: scope.append(result.attachments) };
  } finally {
    finish();
  }
}

export function pasteQuestionAttachments(
  scope: QuestionAttachmentScope,
  uris: ReadonlyArray<string>,
): Promise<QuestionAttachmentResult> {
  return prepareQuestionAttachments(scope, () => convertPastedImagesToAttachments({ uris }));
}

export function pickQuestionAttachments(
  scope: QuestionAttachmentScope,
  kind: ComposerMediaSource | "files",
  maxUploadBytes: number,
): Promise<QuestionAttachmentResult> {
  return prepareQuestionAttachments(scope, async () => {
    const existingCount = getComposerDraftSnapshot(scope.draftKey).attachments.length;
    if (kind === "files") {
      const result = await pickComposerFiles({ existingCount, maxBytes: maxUploadBytes, acceptSelection: scope.isActive });
      return { attachments: result.files, error: result.error };
    }
    return pickComposerMedia({ source: kind, existingCount, maxVideoBytes: maxUploadBytes, acceptSelection: scope.isActive });
  });
}
