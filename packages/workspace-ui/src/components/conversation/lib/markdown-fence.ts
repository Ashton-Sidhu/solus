import { fenceLanguage } from "@solus/document-model/fences";

export function isMarkdownFence(info: string | undefined): boolean {
  const language = fenceLanguage(info);
  return language === "md" || language === "markdown";
}
