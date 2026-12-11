import { githubReferenceAutolinks } from "@solus-mobile/lib/source-control/github-links";
import { githubEmojiAliases } from "@solus-mobile/lib/source-control/pull-request-markdown";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { splitLeadingBom } from "../../lib/markdownDocument";

type MarkdownNode = {
  readonly type: string;
  readonly position?:
    | {
        readonly start: { readonly offset?: number | undefined };
        readonly end: { readonly offset?: number | undefined };
      }
    | undefined;
  readonly children?: readonly MarkdownNode[] | undefined;
};

const parser = unified().use(remarkParse).use(remarkGfm);
const HTML_BLOCK_PARENTS = new Set(["root", "blockquote", "listItem", "footnoteDefinition"]);
const UNLINKED_TYPES = new Set([
  "link",
  "linkReference",
  "image",
  "imageReference",
  "code",
  "inlineCode",
  "html",
  "definition",
]);

type NativePullRequestMarkdown = {
  readonly markdown: string;
  readonly sourceOffset: (offset: number) => number;
};

const CACHE_LIMIT = 400;
const cache = new Map<string, NativePullRequestMarkdown>();

export function nativePullRequestMarkdown(
  markdown: string,
  repositoryUrl: string | null,
  githubEmoji: boolean,
): NativePullRequestMarkdown {
  const key = `${repositoryUrl ?? ""}\u0000${githubEmoji ? 1 : 0}\u0000${markdown}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const rewritten = rewriteMarkdown(markdown, repositoryUrl, githubEmoji);
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, rewritten);
  return rewritten;
}

function rewriteMarkdown(
  markdown: string,
  repositoryUrl: string | null,
  githubEmoji: boolean,
): NativePullRequestMarkdown {
  const [bom, source] = splitLeadingBom(markdown);
  const unchanged = { markdown: source, sourceOffset: (offset: number) => bom.length + offset };
  if (repositoryUrl === null && !githubEmoji) return unchanged;
  const edits: { start: number; end: number; value: string }[] = [];
  const visit = (node: MarkdownNode, inLink: boolean) => {
    const labelled = source[node.position?.start.offset ?? -1] === "[";
    if (node.type === "link" && labelled && !inLink) {
      node.children?.forEach((child) => visit(child, true));
      return;
    }
    if (UNLINKED_TYPES.has(node.type)) return;
    if (node.type === "text") {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined) return;
      const text = source.slice(start, end);
      const found: { start: number; end: number; value: string }[] = [];
      for (const link of inLink || repositoryUrl === null
        ? []
        : githubReferenceAutolinks(text, repositoryUrl)) {
        found.push({
          start: start + link.index,
          end: start + link.index + link.text.length,
          value: `[${link.label}](${link.url})`,
        });
      }
      for (const alias of githubEmoji ? githubEmojiAliases(text) : []) {
        const value = alias.emoji.replaceAll("*", "\\*");
        found.push({
          start: start + alias.index,
          end: start + alias.index + alias.text.length,
          value,
        });
      }
      found.sort((left, right) => left.start - right.start);
      for (const edit of found) {
        if (edit.start >= (edits.at(-1)?.end ?? 0)) edits.push(edit);
      }
    } else if (node.children !== undefined) {
      let protectedHtmlDepth = 0;
      for (const child of node.children) {
        if (child.type === "html" && !HTML_BLOCK_PARENTS.has(node.type)) {
          const start = child.position?.start.offset;
          const end = child.position?.end.offset;
          const tag = start === undefined || end === undefined ? "" : source.slice(start, end);
          const match = /^<(\/)?(?:a|code|pre|script|style)(?=[\s>])/iu.exec(tag);
          if (match) {
            protectedHtmlDepth = Math.max(0, protectedHtmlDepth + (match[1] ? -1 : 1));
          }
        } else if (protectedHtmlDepth === 0) visit(child, inLink);
      }
    }
  };
  visit(parser.parse(markdown), false);
  if (edits.length === 0) return unchanged;
  let rewritten = "";
  let cursor = 0;
  const shifts: { end: number; delta: number }[] = [];
  for (const edit of edits) {
    rewritten += source.slice(cursor, edit.start) + edit.value;
    cursor = edit.end;
    shifts.push({ end: rewritten.length, delta: bom.length + edit.end - rewritten.length });
  }
  rewritten += source.slice(cursor);
  return {
    markdown: rewritten,
    sourceOffset(offset) {
      let delta = bom.length;
      for (const shift of shifts) {
        if (shift.end > offset) break;
        delta = shift.delta;
      }
      return offset + delta;
    },
  };
}
