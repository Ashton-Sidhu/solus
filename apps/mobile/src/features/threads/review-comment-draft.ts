import * as Dialog from "../../components/ui/Dialog";

import { formatComposerContextReference } from "@solus-mobile/features/composer/context-references";
import type { ReviewCommentContextRecord } from "@solus-mobile/features/composer/composer-context";
import { msg } from "gt-react-native";
import { m } from "../../i18n/messages";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { parseReviewInlineComments } from "../review/reviewCommentSelection";
import { insertComposerDraftContext } from "./composer-drafts";

export function appendReviewCommentToDraft(input: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly draftKey?: string;
  readonly text: string;
}): boolean {
  const draftKey = input.draftKey ?? scopedThreadKey(input.environmentId, input.threadId);
  const records: ReviewCommentContextRecord[] = parseReviewInlineComments(input.text).map(
    ({ id: _id, ...comment }) => ({
      ...comment,
      version: 1,
      contextId: uuidv4(),
      kind: "review-comment",
      label: `${comment.filePath.split(/[\\/]/).at(-1) ?? comment.filePath} ${comment.rangeLabel}`,
    }),
  );
  if (
    records.length === 0 ||
    !insertComposerDraftContext(draftKey, {
      text: records.map(formatComposerContextReference).join("\n"),
      context: { version: 1, records },
    })
  ) {
    Dialog.alert(
      m(msg("Too many context items")),
      m(msg("Remove some context from the draft and try again.")),
    );
    return false;
  }
  return true;
}
