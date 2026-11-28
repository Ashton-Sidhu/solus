import { fenceLanguage } from "@solus/document-model/fences";

/** A ```md or ```markdown fence in a reply: source the reader can also
 *  preview as it reads, with the reply's own renderer. */
export function isMarkdownFence(info: string | undefined): boolean {
  const language = fenceLanguage(info);
  return language === "md" || language === "markdown";
}
