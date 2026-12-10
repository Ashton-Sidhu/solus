import { parseFileHref } from "../../../lib/filePreview";
import { isGithubAttachment } from "../../../lib/githubMarkdown";
import { isMarkdownVideo, markdownAssetId } from "../../conversation/lib/markdown-image";

interface LinkActivationModifiers {
  metaKey: boolean;
  ctrlKey: boolean;
}

export type LinkActivation =
  | { kind: "file"; path: string; line?: number }
  | { kind: "open" }
  | { kind: "preview" };

export function linkActivation(
  href: string,
  modifiers: LinkActivationModifiers,
): LinkActivation {
  const file = parseFileHref(href);
  if (file) return { kind: "file", path: file.path, line: file.line };
  return modifiers.metaKey || modifiers.ctrlKey ? { kind: "open" } : { kind: "preview" };
}

export function opensAsVideo(href: string, text: string | null): boolean {
  return isMarkdownVideo(href, null, markdownAssetId(href)) || (isGithubAttachment(href) && text?.trim() === href);
}

export function linkDestinationLabel(href: string): string {
  try {
    const url = new URL(href);
    if (url.protocol === "mailto:") return url.pathname;
    return url.hostname.replace(/^www\./, "") || href;
  } catch {
    return href;
  }
}
