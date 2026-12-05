import {
  parseReferenceTokens,
  referenceCopyText,
  referenceHref,
  type ReferenceParseOptions,
  type ReferenceToken,
  type ReferenceTokenRange,
} from "./reference-tokens";

export const REFERENCE_ATTRIBUTE = "data-solus-reference";

export interface ReferenceClipboard {
  plain: string;
  html: string;
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function textHtml(text: string): string {
  return escapeHtml(text).replaceAll("\n", "<br>");
}

export function referenceClipboard(text: string, ranges: readonly ReferenceTokenRange[]): ReferenceClipboard {
  let plain = "";
  let html = "";
  let at = 0;
  for (const range of ranges) {
    if (range.from < at) continue;
    const between = text.slice(at, range.from);
    const readable = referenceCopyText(range.token);
    plain += between + readable;
    html += `${textHtml(between)}<span ${REFERENCE_ATTRIBUTE}="${escapeHtml(text.slice(range.from, range.to))}">${escapeHtml(readable)}</span>`;
    at = range.to;
  }
  const rest = text.slice(at);
  return { plain: plain + rest, html: html + textHtml(rest) };
}

function copiedText(chip: Element): string {
  let text = "";
  const walker = chip.ownerDocument.createTreeWalker(chip, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement?.closest("svg, .solus-token__shown-only")) text += node.textContent ?? "";
  }
  return text;
}

export function isOneReference(source: string, options: ReferenceParseOptions): boolean {
  const ranges = parseReferenceTokens(source, options);
  return ranges.length === 1 && ranges[0].from === 0 && ranges[0].to === source.length;
}

export function restoreReferences(plain: string, html: string, options: ReferenceParseOptions = {}): string | null {
  if (!html.includes(REFERENCE_ATTRIBUTE)) return null;
  const copied = new DOMParser().parseFromString(html, "text/html");
  let restored = "";
  let at = 0;
  for (const chip of copied.querySelectorAll(`[${REFERENCE_ATTRIBUTE}]`)) {
    const source = chip.getAttribute(REFERENCE_ATTRIBUTE) ?? "";
    if (!isOneReference(source, options)) continue;
    const readable = copiedText(chip);
    const index = readable ? plain.indexOf(readable, at) : -1;
    if (index < 0) continue;
    restored += plain.slice(at, index) + source;
    at = index + readable.length;
  }
  return at === 0 ? null : restored + plain.slice(at);
}

function referenceIn(source: string): ReferenceToken | null {
  if (/^\/[a-zA-Z-]+(?::[a-zA-Z-]+)*$/.test(source)) return { kind: "slash", command: source };
  const ranges = parseReferenceTokens(source);
  return ranges.length === 1 && ranges[0].from === 0 && ranges[0].to === source.length ? ranges[0].token : null;
}

function documentChip(copied: Document, token: ReferenceToken): Node {
  const readable = referenceCopyText(token);
  if ((token.kind === "file" && !token.projectFolder) || token.kind === "slash") {
    const chip = copied.createElement("span");
    if (token.kind === "file") {
      chip.setAttribute("data-file-ref", token.path);
      chip.setAttribute("path", token.path);
      chip.setAttribute("name", token.name);
    } else {
      chip.setAttribute("data-slash-ref", token.command);
      chip.setAttribute("command", token.command);
    }
    chip.textContent = readable;
    return chip;
  }
  const href = referenceHref(token);
  if (!href) return copied.createTextNode(readable);
  const link = copied.createElement("a");
  link.setAttribute("href", href);
  link.textContent = readable;
  return link;
}

export function referencesAsDocumentHtml(html: string): string {
  if (!html.includes(REFERENCE_ATTRIBUTE) || html.includes("data-pm-slice")) return html;
  const copied = new DOMParser().parseFromString(html, "text/html");
  for (const chip of copied.querySelectorAll(`[${REFERENCE_ATTRIBUTE}]`)) {
    const token = referenceIn(chip.getAttribute(REFERENCE_ATTRIBUTE) ?? "");
    if (token) chip.replaceWith(documentChip(copied, token));
  }
  return copied.body.innerHTML;
}
