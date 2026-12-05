import { decodeHtmlEntities } from "./html-entities";
import { hostPathBaseName } from "@solus/contracts/host-path";

export type MarkdownTextSegment =
  | { type: "text"; value: string }
  | { type: "file"; path: string }
  | { type: "slash"; command: string };

const FILE_RE = /(?:^|(?<=\s))@(?:"([^"\n]+)"|([^\s"]\S*))/g;
const SLASH_RE =
  /(?:^|(?<=\s))\/[a-zA-Z][a-zA-Z0-9_-]*(?::[a-zA-Z][a-zA-Z0-9_-]*)*(?![\w./:])/g;

export interface FileChipParts {
  prefix: string;
  label: string;
  suffix: string;
}

export function fileChipParts(path: string): FileChipParts {
  const token = path;
  const label = hostPathBaseName(path);
  const start = label ? token.lastIndexOf(label) : token.length;
  return {
    prefix: token.slice(0, start),
    label,
    suffix: token.slice(start + label.length),
  };
}

export interface LinkChipCopyParts {
  open: string;
  close: string;
}

export function linkReference(label: string, href: string): string {
  return `[${label.replaceAll("[", "\\[").replaceAll("]", "\\]")}](${href})`;
}

export interface FileLinkCopyParts extends LinkChipCopyParts {
  isLabelCopied: boolean;
}

export function fileLinkCopyParts(path: string, line: number | undefined, shown: string): FileLinkCopyParts {
  const copied = line ? `${path}:${line}` : path;
  if (!shown || !copied.endsWith(shown)) return { open: copied, close: "", isLabelCopied: false };
  return { open: copied.slice(0, -shown.length), close: "", isLabelCopied: true };
}

export interface FileMentionTarget {
  path: string;
  line?: number;
}

const LINE_SUFFIX_RE = /^(.+?):(\d+)(?:-\d+)?$/;

export function fileMentionTarget(mention: string): FileMentionTarget {
  const match = mention.match(LINE_SUFFIX_RE);
  return match ? { path: match[1], line: Number(match[2]) } : { path: mention };
}

export function tokenizeMarkdownText(text: string): MarkdownTextSegment[] {
  text = decodeHtmlEntities(text);
  type Hit = { start: number; end: number; segment: MarkdownTextSegment };
  const hits: Hit[] = [];

  for (const match of text.matchAll(FILE_RE)) {
    hits.push({
      start: match.index,
      end: match.index + match[0].length,
      segment: { type: "file", path: match[1] ?? match[2] },
    });
  }
  for (const match of text.matchAll(SLASH_RE)) {
    hits.push({
      start: match.index,
      end: match.index + match[0].length,
      segment: { type: "slash", command: match[0] },
    });
  }
  hits.sort((a, b) => a.start - b.start);

  const segments: MarkdownTextSegment[] = [];
  let cursor = 0;
  for (const hit of hits) {
    if (hit.start < cursor) continue;
    if (hit.start > cursor) {
      segments.push({ type: "text", value: text.slice(cursor, hit.start) });
    }
    segments.push(hit.segment);
    cursor = hit.end;
  }
  if (cursor < text.length) {
    segments.push({ type: "text", value: text.slice(cursor) });
  }
  return segments;
}
