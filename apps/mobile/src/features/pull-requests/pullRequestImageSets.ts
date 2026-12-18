import { videoMimeType } from "@solus-mobile/lib/shared/video";
import type { Image } from "mdast";
import {
  nativeMarkdownDocument,
  markdownReferenceDefinitions,
  withReferenceDefinitions,
} from "../../lib/markdownDocument";

type PullRequestBlock =
  | { kind: "markdown"; offset: number; markdown: string }
  | { kind: "images"; offset: number; images: Image[] };

export function pullRequestImageSets(markdown: string): PullRequestBlock[] {
  const original: PullRequestBlock[] = [{ kind: "markdown", offset: 0, markdown }];
  if (!/(?:!\[|<img\b)[\s\S]*?(?:!\[|<img\b)/i.test(markdown)) return original;
  const { source, document } = nativeMarkdownDocument(markdown);
  const blocks: PullRequestBlock[] = [];
  let cursor = 0;
  let images: Image[] = [];
  let start = 0;
  let end = 0;
  const definitions = markdownReferenceDefinitions(source);
  function appendText(until: number) {
    const text = source.slice(cursor, until);
    if (text.trim())
      blocks.push({
        kind: "markdown",
        offset: cursor,
        markdown: withReferenceDefinitions(text, definitions),
      });
  }
  function flush() {
    if (images.length > 1) {
      appendText(start);
      blocks.push({ kind: "images", offset: start, images });
      cursor = end;
    }
    images = [];
  }
  for (const block of document.children) {
    if (
      block.type !== "paragraph" ||
      block.position?.start.offset === undefined ||
      block.position.end.offset === undefined ||
      !block.children.every(
        (child) =>
          child.type === "break" ||
          (child.type === "text" && !child.value.trim()) ||
          (child.type === "image" &&
            child.url &&
            !videoMimeType({ name: child.url.split(/[?#]/)[0]!, mimeType: "" })),
      )
    ) {
      flush();
      continue;
    }
    if (!images.length) start = block.position.start.offset;
    end = block.position.end.offset;
    for (const child of block.children) if (child.type === "image") images.push(child);
  }
  flush();
  if (!blocks.length) return original;
  appendText(source.length);
  return blocks;
}
