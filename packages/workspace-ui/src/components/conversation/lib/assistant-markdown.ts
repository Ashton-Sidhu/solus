import type { SvelteMarkdownOptions } from "@humanspeak/svelte-markdown";
import type { MarkedExtension } from "marked";
import { bareTagMarkedExtension, rawHtmlMarkedExtension } from "./raw-html";
import {
  FILE_CHIP_PUNCTUATION_RE,
  SPACED_IMAGE_PATH_RE,
  alertMarkedExtension,
  fileChipGroupMarkedExtension,
  footnoteMarkedExtension,
  hasSessionUrl,
  sessionUrlMarkedExtension,
  spacedImagePathMarkedExtension,
} from "./markdown-extensions";
import { decodeHtmlEntities } from "./html-entities";

export const assistantMarkdownOptions: SvelteMarkdownOptions = {};

export function codeFileLinkLabel(text: string | undefined, line?: number): string | null {
  const match = text?.match(/^(`+)([\s\S]*)\1$/);
  if (!match) return null;

  const label = decodeHtmlEntities(match[2]);
  const lineSuffix = line ? `:${line}` : "";
  return lineSuffix && label.endsWith(lineSuffix)
    ? label.slice(0, -lineSuffix.length)
    : label;
}

const ALERT_RE = /^ {0,3}>\s*\[!(?:note|tip|important|warning|caution)\]/im;
const FOOTNOTE_RE = /\[\^[^\]\s]+\]/;

const extensionSets = new Map<number, MarkedExtension[]>();

function extensionSet(
  rawHtml: boolean,
  alert: boolean,
  footnote: boolean,
  spacedImagePath: boolean,
  fileChipPunctuation: boolean,
  sessionUrl: boolean,
): MarkedExtension[] {
  const key = (rawHtml ? 1 : 0) | (alert ? 2 : 0) | (footnote ? 4 : 0) | (spacedImagePath ? 8 : 0) | (fileChipPunctuation ? 16 : 0) | (sessionUrl ? 32 : 0);
  let set = extensionSets.get(key);
  if (!set) {
    set = [
      ...(rawHtml ? [rawHtmlMarkedExtension, bareTagMarkedExtension] : []),
      ...(alert ? [alertMarkedExtension] : []),
      ...(footnote ? [footnoteMarkedExtension] : []),
      ...(spacedImagePath ? [spacedImagePathMarkedExtension] : []),
      ...(fileChipPunctuation ? [fileChipGroupMarkedExtension] : []),
      ...(sessionUrl ? [sessionUrlMarkedExtension] : []),
    ];
    extensionSets.set(key, set);
  }
  return set;
}

type ExtensionScan = {
  source: string;
  lineStart: number;
  fence: string | undefined;
  rawHtml: boolean;
  alert: boolean;
  footnote: boolean;
  spacedImagePath: boolean;
  fileChipPunctuation: boolean;
  sessionUrl: boolean;
};

function scanLine(line: string, fence: string | undefined): { fence: string | undefined; rawHtml: boolean } {
  const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
  if (marker) {
    if (!fence) return { fence: marker, rawHtml: false };
    if (marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) return { fence: undefined, rawHtml: false };
    return { fence, rawHtml: false };
  }
  return { fence, rawHtml: !fence && line.includes("<") };
}

let lastScan: ExtensionScan | undefined;

function scanExtensions(source: string): ExtensionScan {
  const previous = lastScan && source.startsWith(lastScan.source) ? lastScan : undefined;
  const scan: ExtensionScan = previous
    ? { ...previous, source }
    : { source, lineStart: 0, fence: undefined, rawHtml: false, alert: false, footnote: false, spacedImagePath: false, fileChipPunctuation: false, sessionUrl: false };
  let last = scan.lineStart - 1;
  while (last >= 0 && /\s/.test(source[last])) last--;
  const tail = source.slice(source.lastIndexOf("\n", last) + 1);
  scan.alert ||= ALERT_RE.test(tail);
  scan.footnote ||= FOOTNOTE_RE.test(tail);
  scan.spacedImagePath ||= SPACED_IMAGE_PATH_RE.test(tail);
  scan.fileChipPunctuation ||= FILE_CHIP_PUNCTUATION_RE.test(tail);
  scan.sessionUrl ||= hasSessionUrl(tail);
  let lineStart = scan.lineStart;
  while (!scan.rawHtml) {
    const lineEnd = source.indexOf("\n", lineStart);
    const line = scanLine(source.slice(lineStart, lineEnd === -1 ? undefined : lineEnd), scan.fence);
    scan.rawHtml = line.rawHtml;
    if (lineEnd === -1) break;
    scan.fence = line.fence;
    lineStart = lineEnd + 1;
  }
  scan.lineStart = scan.rawHtml ? source.lastIndexOf("\n") + 1 : lineStart;
  lastScan = scan;
  return scan;
}

export function assistantMarkdownExtensions(source: string): MarkedExtension[] {
  const scan = scanExtensions(source);
  return extensionSet(scan.rawHtml, scan.alert, scan.footnote, scan.spacedImagePath, scan.fileChipPunctuation, scan.sessionUrl);
}
