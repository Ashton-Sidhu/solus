import type { ComposerContext } from "@solus-mobile/features/composer/composer-context";
import {
  projectComposerContextForProvider,
  replaceComposerContextReferences,
} from "@solus-mobile/features/composer/context-references";
import { formatReviewCommentBlock } from "../review/reviewCommentSelection";

export function sessionPromptText(text: string, context?: ComposerContext): string {
  if (!context) return text;
  const records = new Map(context.records.map((record) => [record.contextId, record]));
  const expanded = replaceComposerContextReferences(text, (reference) => {
    const item = records.get(reference.contextId);
    return item?.kind === "review-comment" && !("payload" in item) && !item.pullRequest
      ? formatReviewCommentBlock(item)
      : reference.source;
  });
  return projectComposerContextForProvider({ text: expanded, records: context.records });
}
