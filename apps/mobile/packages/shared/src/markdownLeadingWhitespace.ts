import type { Root } from "mdast";
import type { Transformer } from "unified";

import { GITHUB_ALERT_MARKER } from "./markdownGithubAlerts.ts";

interface MarkdownPoint {
  readonly line: number;
  readonly column: number;
  readonly offset?: number | undefined;
}

interface MarkdownNode {
  readonly type: string;
  value?: string;
  position?: { readonly start: MarkdownPoint; readonly end: MarkdownPoint } | undefined;
  children?: MarkdownNode[];
  data?: Record<string, unknown> | undefined;
}

type Container =
  | { readonly kind: "quote" }
  | { readonly kind: "item"; readonly node: MarkdownNode; indent?: number | null }
  | { readonly kind: "indent"; readonly indent: number };

interface Cursor {
  offset: number;
  column: number;
  insideTab: boolean;
}

interface Source {
  readonly text: string;
  readonly lineStarts: readonly number[];
}

const LINE_ENDING = /\r\n|\r|\n/g;
const MAY_KEEP_WHITESPACE = /(?:^|[\r\n])[ \t]|>(?:\t|[ \t]{2})/;
const LIST_MARKER = /[-*+]|\d{1,9}[.)]/y;
const INLINE_CONTAINERS = new Set(["emphasis", "strong", "delete", "link", "linkReference"]);
const nextTabStop = (column: number) => (Math.floor(column / 4) + 1) * 4;
const isBlank = (character: string | undefined) => character === " " || character === "\t";

function columnAt(source: Source, line: number, offset: number): number {
  let column = 0;
  for (let index = source.lineStarts[line - 1]!; index < offset; index++) {
    column = source.text[index] === "\t" ? nextTabStop(column) : column + 1;
  }
  return column;
}

function skipColumns(source: Source, cursor: Cursor, width: number): boolean {
  let left = width;
  while (left > 0) {
    const character = source.text[cursor.offset];
    if (!isBlank(character)) return false;
    const step = character === " " ? 1 : nextTabStop(cursor.column) - cursor.column;
    if (step > left) {
      cursor.column += left;
      cursor.insideTab = true;
      return true;
    }
    cursor.offset += 1;
    cursor.column += step;
    cursor.insideTab = false;
    left -= step;
  }
  return true;
}

function itemContent(source: Source, item: MarkdownNode): Cursor | undefined {
  const start = item.position?.start;
  if (start?.offset === undefined) return undefined;
  LIST_MARKER.lastIndex = start.offset;
  const marker = LIST_MARKER.exec(source.text)?.[0];
  if (!marker) return undefined;
  const end = start.offset + marker.length;
  const cursor: Cursor = {
    offset: end,
    column: columnAt(source, start.line, end),
    insideTab: false,
  };
  let offset = end;
  let column = cursor.column;
  while (isBlank(source.text[offset])) {
    column = source.text[offset] === "\t" ? nextTabStop(column) : column + 1;
    offset += 1;
  }
  const blankLine = offset >= source.text.length || /[\r\n]/.test(source.text[offset]!);
  if (!blankLine && column - cursor.column <= 4) return { offset, column, insideTab: false };
  if (blankLine) return { ...cursor, column: cursor.column + 1 };
  skipColumns(source, cursor, 1);
  return cursor;
}

function containerEnd(
  source: Source,
  line: number,
  chain: readonly Container[],
  depth = chain.length,
): Cursor | undefined {
  const cursor: Cursor = { offset: source.lineStarts[line - 1]!, column: 0, insideTab: false };
  for (let index = 0; index < depth; index++) {
    const container = chain[index]!;
    if (container.kind === "quote") {
      const indentation = { ...cursor };
      while (isBlank(source.text[cursor.offset]) && skipColumns(source, cursor, 1)) {
        if (cursor.column - indentation.column > 3) return undefined;
      }
      if (cursor.insideTab || source.text[cursor.offset] !== ">") return undefined;
      cursor.offset += 1;
      cursor.column += 1;
      if (isBlank(source.text[cursor.offset])) skipColumns(source, cursor, 1);
      continue;
    }
    if (container.kind === "item" && container.node.position?.start.line === line) {
      const content = itemContent(source, container.node);
      if (!content) return undefined;
      Object.assign(cursor, content);
      continue;
    }
    const indent =
      container.kind === "indent" ? container.indent : itemIndent(source, chain, index);
    if (indent === undefined || !skipColumns(source, cursor, indent)) return undefined;
  }
  return cursor;
}

function itemIndent(
  source: Source,
  chain: readonly Container[],
  index: number,
): number | undefined {
  const item = chain[index];
  if (item?.kind !== "item") return undefined;
  if (item.indent === undefined) {
    const line = item.node.position?.start.line;
    const parent = line === undefined ? undefined : containerEnd(source, line, chain, index);
    const content = itemContent(source, item.node);
    item.indent = parent && content ? content.column - parent.column : null;
  }
  return item.indent ?? undefined;
}

function typedWhitespace(
  source: Source,
  line: number,
  paragraph: MarkdownNode,
  chain: readonly Container[],
): string {
  const cursor = containerEnd(source, line, chain);
  if (!cursor) return "";
  const start = paragraph.position!.start;
  let end = cursor.offset;
  if (line === start.line) end = start.offset!;
  else while (isBlank(source.text[end])) end++;
  const typed = source.text.slice(cursor.offset, end);
  if (end <= cursor.offset || !/^[ \t]+$/.test(typed)) return "";
  return cursor.insideTab
    ? " ".repeat(nextTabStop(cursor.column) - cursor.column) + typed.slice(1)
    : typed;
}

function whitespaceNode(value: string): MarkdownNode {
  return {
    type: "text",
    value,
    data: {
      hName: "span",
      hProperties: { dataLeadingWhitespace: "" },
      hChildren: [
        { type: "text", value: "" },
        { type: "text", value },
      ],
    },
  };
}

function startsBlank(node: MarkdownNode): boolean {
  if (typeof node.value === "string") return /^[ \t\r\n]/.test(node.value);
  const first = node.children?.[0];
  return first !== undefined && startsBlank(first);
}

function withValue({ position: _position, ...text }: MarkdownNode, value: string): MarkdownNode {
  return { ...text, value };
}

function trimmedAfterBreak(node: MarkdownNode): MarkdownNode {
  const value = node.value ?? "";
  if (node.type === "text" && /^[ \t]/.test(value)) {
    return withValue(node, value.replace(/^[ \t]+/, ""));
  }
  if (node.type === "inlineCode" && /^[ \t\r\n]/.test(value)) {
    return { ...node, value: value.replace(/^(?:[ \t]|\r?\n|\r)+/, "") };
  }
  const head = node.children?.[0];
  if (INLINE_CONTAINERS.has(node.type) && node.type !== "linkReference" && head?.type === "text") {
    return { ...node, children: [trimmedAfterBreak(head), ...node.children!.slice(1)] };
  }
  return node;
}

function settle(children: MarkdownNode[], at: number, afterBreak: boolean): void {
  if (afterBreak && children[at + 1]) children[at + 1] = trimmedAfterBreak(children[at + 1]!);
  let index = at + 1;
  while (children[index]?.type === "text" && children[index]!.value === "") index++;
  const content = children[index];
  if (!content || content.type === "break" || startsBlank(content)) children.splice(at, 1);
}

function restoreParagraph(
  source: Source,
  paragraph: MarkdownNode,
  chain: readonly Container[],
  skipFirstLine: boolean,
): void {
  const start = paragraph.position?.start;
  if (start?.offset === undefined || !paragraph.children) return;
  const typed = (at: number) => typedWhitespace(source, at, paragraph, chain);
  const inserted = new Set<MarkdownNode>();
  const indentation = (value: string) => {
    const node = whitespaceNode(value);
    inserted.add(node);
    return node;
  };
  let line = start.line;

  const split = (text: MarkdownNode): MarkdownNode[] => {
    const value = text.value ?? "";
    const endings = [...value.matchAll(LINE_ENDING)];
    if (
      endings.length === 0 ||
      (text.position && text.position.end.line - text.position.start.line !== endings.length)
    ) {
      return [text];
    }
    const parts: MarkdownNode[] = [];
    let cut = 0;
    for (const ending of endings) {
      line += 1;
      const whitespace = typed(line);
      if (!whitespace) continue;
      const at = ending.index + ending[0].length;
      parts.push(withValue(text, value.slice(cut, at)), indentation(whitespace));
      cut = at;
    }
    if (parts.length === 0) return [text];
    if (cut < value.length) parts.push(withValue(text, value.slice(cut)));
    return parts;
  };

  const walk = (parent: MarkdownNode) => {
    const children: MarkdownNode[] = [];
    for (const child of parent.children ?? []) {
      line = child.position?.start.line ?? line;
      if (child.type === "text") {
        children.push(...split(child));
      } else {
        children.push(child);
        if (child.type === "break") {
          line = child.position?.end.line ?? line + 1;
          const whitespace = typed(line);
          if (whitespace) children.push(indentation(whitespace));
        } else if (INLINE_CONTAINERS.has(child.type)) {
          walk(child);
        }
      }
      line = child.position?.end.line ?? line;
    }
    for (let index = children.length - 1; index >= 0; index--) {
      if (inserted.has(children[index]!)) settle(children, index, true);
    }
    parent.children = children;
  };

  const first = skipFirstLine ? "" : typed(start.line);
  walk(paragraph);
  if (first) {
    paragraph.children.unshift(indentation(first));
    settle(paragraph.children, 0, false);
  }
}

function startsWithAlertMarker(paragraph: MarkdownNode): boolean {
  const first = paragraph.children?.[0];
  return first?.type === "text" && GITHUB_ALERT_MARKER.test(first.value ?? "");
}

function visit(
  source: Source,
  node: MarkdownNode,
  chain: readonly Container[],
  firstInQuote: boolean,
): void {
  if (node.type === "paragraph") {
    restoreParagraph(source, node, chain, firstInQuote && startsWithAlertMarker(node));
    return;
  }
  const inner =
    node.type === "root" || node.type === "list"
      ? chain
      : node.type === "blockquote"
        ? [...chain, { kind: "quote" } as const]
        : node.type === "listItem"
          ? [...chain, { kind: "item", node } as const]
          : undefined;
  if (!inner) return;
  node.children?.forEach((child, index) =>
    visit(source, child, inner, node.type === "blockquote" && index === 0),
  );
}

export function keepLeadingWhitespace(
  node: { readonly type: string; readonly children?: readonly object[] | undefined },
  source: string,
  indent = 0,
): void {
  if (!MAY_KEEP_WHITESPACE.test(source)) return;
  const lineStarts = [0];
  for (const ending of source.matchAll(LINE_ENDING))
    lineStarts.push(ending.index + ending[0].length);
  const chain: Container[] = indent > 0 ? [{ kind: "indent", indent }] : [];
  visit({ text: source, lineStarts }, node as MarkdownNode, chain, false);
}

const enabledProcessors = new WeakSet<object>();

export function remarkEnableLeadingWhitespace(this: object): undefined {
  enabledProcessors.add(this);
}

export function keepsLeadingWhitespace(processor: object): boolean {
  return enabledProcessors.has(processor);
}

export function remarkKeepLeadingWhitespace(this: object): Transformer<Root> {
  return (tree, file) => {
    if (enabledProcessors.has(this)) keepLeadingWhitespace(tree, String(file));
  };
}
