import { frontMatterBlock } from "@solus/document-model/front-matter";

/** The part of a Markdown fence its preview renders. Front matter is data for
 *  whatever reads the file, and marked reads it as a rule and a heading, so
 *  the preview leaves it out. The source view and Copy keep it. */
export function markdownFencePreviewSource(text: string): string {
  const block = frontMatterBlock(text);
  return block ? text.slice(block.raw.length) : text;
}
