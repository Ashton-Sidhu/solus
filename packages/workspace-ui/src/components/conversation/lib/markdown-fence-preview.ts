import { frontMatterBlock } from "@solus/document-model/front-matter";

export function markdownFencePreviewSource(text: string): string {
  const block = frontMatterBlock(text);
  return block ? text.slice(block.raw.length) : text;
}
