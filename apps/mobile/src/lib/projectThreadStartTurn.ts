import { splitsSurrogatePair } from "@solus-mobile/lib/shared/assistantCitations";
import { threadTitleTextFromPrompt } from "@solus-mobile/lib/shared/threadTitle";
import { msg } from "gt-react-native";

import { m } from "../i18n/messages";

function attachedImagesLabel(count: number): string {
  return count === 1 ? m(msg("Attached image")) : m(msg("Attached images"));
}

export function deriveThreadTitleFromPrompt(value: string): string {
  const title = threadTitleTextFromPrompt(value, attachedImagesLabel) || m(msg("New thread"));
  if (title.length <= 72) return title;
  const end = splitsSurrogatePair(title, 69) ? 68 : 69;
  return `${title.slice(0, end).trimEnd()}...`;
}
