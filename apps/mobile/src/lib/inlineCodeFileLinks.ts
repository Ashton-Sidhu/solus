import {
  inlineCodeFilePathCandidate,
  parseMarkdownFileLink,
} from "@solus-mobile/lib/shared/markdownLinks";

export interface MarkdownEdit {
  readonly start: number;
  readonly end: number;
  readonly content: string;
}

export function isInlineCodeFileLink(code: string, fileLink: RegExp): boolean {
  return fileLink.test(code) || (/\s/.test(code) && inlineCodeFilePathCandidate(code) !== null);
}

export function inlineCodeFileLink(code: string, fileLink: RegExp): string | null {
  if (
    !isInlineCodeFileLink(code, fileLink) ||
    parseMarkdownFileLink(code) === null ||
    /[<>]/.test(code)
  )
    return null;
  const escaped = code.replace(/[\\[\]&|]/g, "\\$&");
  return `[${escaped}](<${escaped}>)`;
}

export function isTableDelimiterRow(line: string): boolean {
  if (!line.includes("-")) return false;
  const row = line.replace(/^[ \t>]+/, "").trim();
  return row
    .replace(/^\||\|$/g, "")
    .split("|")
    .every((cell) => /^:?-+:?$/.test(cell.trim()));
}

interface Fence {
  readonly marker: string;
  readonly indent: number;
}

function openingFence(line: string): Fence | undefined {
  const [, indent = "", marker] = /^( {0,3})(`{3,}(?=[^`]*$)|~{3,})/.exec(line) ?? [];
  return marker ? { marker, indent: indent.length } : undefined;
}

/** The fence still open after `line`, or null when a list item may have ended the fence. */
function fenceAfter(line: string, fence: Fence): Fence | undefined | null {
  const indent = line.search(/[^ ]/);
  if (indent === -1) return fence;
  if (fence.indent > 0 && (indent < fence.indent || line[indent] === "\t")) return null;
  const marker = /^ *(`+|~+)[ \t]*$/.exec(line)?.[1];
  if (!marker || marker[0] !== fence.marker[0] || marker.length < fence.marker.length) return fence;
  if (indent < 4) return undefined;
  return fence.indent > 0 ? null : fence;
}

interface CodeSpan {
  readonly start: number;
  readonly end: number;
  readonly code: string;
}

/** The code spans of a line and its text with a backtick for each span, or null when they are unclear. */
function lineCodeSpans(line: string): { readonly prose: string; readonly spans: CodeSpan[] } | null {
  const parts = line.split("`");
  if (parts.length % 2 === 0 || /``|\\`/.test(line)) return null;
  const spans: CodeSpan[] = [];
  let prose = "";
  let offset = 0;
  parts.forEach((part, index) => {
    if (index % 2 === 0) {
      prose += part;
      offset += part.length;
      return;
    }
    prose += "`";
    const end = offset + part.length + 2;
    spans.push({ start: offset, end, code: /^ .*[^ ].* $/.test(part) ? part.slice(1, -1) : part });
    offset = end;
  });
  return { prose, spans };
}

const LINK_WITHOUT_CODE = /(?<!\\)\[(?!\^)[^[\]`\\]*\]\([^()\s\p{Cc}`<>\\]*\)/gu;
const BARE_URL = /https?:|www\./i;
// A slash after a letter or a number continues a word, unless an email address ends there.
const MAY_START_PROSE_PATH = /(?:^|[^\p{L}\p{N}])\/[^\s<>"'`]|@/u;

function urlRunsIntoCodeOrLink(word: string): boolean {
  const url = word.search(BARE_URL);
  return url !== -1 && /[`\]]/.test(word.slice(url));
}

/** True when HTML, a definition, a link, a fence or a URL can change what is code in the line. */
function proseNeedsParser(prose: string, mayHaveProseFiles: boolean): boolean {
  const text = prose.includes("](") ? prose.replace(LINK_WITHOUT_CODE, "]") : prose;
  return (
    /<[a-z!/?]|\]:|\]\(|~~~/i.test(text) ||
    (BARE_URL.test(text) && text.split(/\s/).some(urlRunsIntoCodeOrLink)) ||
    (mayHaveProseFiles && MAY_START_PROSE_PATH.test(text))
  );
}

const LINE_CONTAINERS = /^( *)(?:(?:[-+*]|\d{1,9}[.)]) {1,4}|> {0,4})*/;

/** What the lines since the last blank line or fence can be. */
interface Block {
  readonly inParagraph: boolean;
  readonly hasPipe: boolean;
  readonly hasPipeInCode: boolean;
  readonly hasDelimiterRow: boolean;
}

const NO_BLOCK: Block = {
  inParagraph: false,
  hasPipe: false,
  hasPipeInCode: false,
  hasDelimiterRow: false,
};

function blockAfter(line: string, text: string, spans: readonly CodeSpan[], block: Block): Block {
  const hasPipe = block.hasPipe || line.includes("|");
  const hasDelimiterRow =
    block.hasDelimiterRow || ((hasPipe || line.includes(":")) && isTableDelimiterRow(line));
  const startsParagraph = !/^(?:#|[-=+*_ ]*$|\d{1,9}[.)]$)/.test(text);
  return {
    inParagraph: startsParagraph && !hasPipe && !hasDelimiterRow,
    hasPipe,
    hasPipeInCode: block.hasPipeInCode || spans.some((span) => span.code.includes("|")),
    hasDelimiterRow,
  };
}

/**
 * The edits that the markdown parser would give when every file to link is inline code, without a
 * parse. Null when a line needs the parser to tell code, links, tables and prose apart: a wrong
 * answer here is a wrong link.
 */
export function inlineCodeFileEdits(
  source: string,
  fileLink: RegExp,
  mayHaveProseFiles: boolean,
): MarkdownEdit[] | null {
  if (/[\r\0]/.test(source)) return null;
  const edits: MarkdownEdit[] = [];
  let fence: Fence | undefined;
  let block = NO_BLOCK;
  let nextStart = 0;
  for (const line of source.split("\n")) {
    const lineStart = nextStart;
    nextStart += line.length + 1;
    if (fence) {
      const open = fenceAfter(line, fence);
      if (open === null) return null;
      fence = open;
      continue;
    }
    fence = openingFence(line);
    if (fence || /^[ \t]*$/.test(line)) {
      block = NO_BLOCK;
      continue;
    }

    const code = lineCodeSpans(line);
    if (!code || proseNeedsParser(code.prose, mayHaveProseFiles)) return null;
    const [containers, indent] = LINE_CONTAINERS.exec(line)!;
    const text = line.slice(containers.length);
    const mayBeIndentedCode =
      text.startsWith(" ") || line.includes("\t") || (indent!.length > 3 && !block.inParagraph);
    if (mayBeIndentedCode && code.spans.length > 0) return null;

    block = blockAfter(line, text, code.spans, block);
    if (mayBeIndentedCode) block = { ...block, inParagraph: false };
    if (block.hasPipeInCode && block.hasDelimiterRow) return null;
    for (const span of code.spans) {
      const content = inlineCodeFileLink(span.code, fileLink);
      if (content)
        edits.push({ start: lineStart + span.start, end: lineStart + span.end, content });
    }
  }
  return edits;
}
