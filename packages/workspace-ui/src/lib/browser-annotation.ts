import { cutText, cutTextEnd } from "@solus/contracts/text-cut";
import type { Attachment, BrowserMark } from "@solus/contracts/types";

export interface BrowserMarkChip {
  id: string;
  tool: BrowserMark["tool"];
  pin: number;
  label: string;
  isQuote: boolean;
  title: string;
  resolved: boolean;
  host: string | null;
  path: string;
  theme: "light" | "dark" | null;
}

const TOOL_NOUN = {
  pick: "Comment on",
  region: "Region around",
  draw: "Drawing on",
} satisfies Record<BrowserMark["tool"], string>;

const LABEL_MAX_CHARS = 28;

export function middleEllipsis(text: string, max = LABEL_MAX_CHARS): string {
  if (text.length <= max) return text;
  const head = Math.ceil((max - 1) / 2);
  const tail = max - 1 - head;
  return `${cutText(text, head)}…${cutTextEnd(text, tail)}`;
}

function quotedNote(note: string): string {
  const words = note.trim().split(/\s+/).slice(0, 4).join(" ");
  return `“${words}${note.trim().split(/\s+/).length > 4 ? "…" : ""}”`;
}

export function browserMarkChips(attachment: Attachment): BrowserMarkChip[] {
  const data = attachment.designData;
  const address = splitAddress(data?.pageURL);

  return (data?.browserMarks ?? []).map((mark) => {
    const selector = mark.selector?.trim();
    const note = mark.note?.trim();
    const isQuote = !selector && !!note;
    const raw = selector || (note ? quotedNote(note) : `mark ${mark.pin}`);
    return {
      id: mark.id,
      tool: mark.tool,
      pin: mark.pin,
      label: isQuote ? raw : middleEllipsis(raw),
      isQuote,
      title: `${TOOL_NOUN[mark.tool]} ${raw}`,
      resolved: !!selector || isQuote,
      host: address.host,
      path: address.path,
      theme: data?.browserAppearance ?? null,
    };
  });
}

interface ChipAddress {
  host: string | null;
  path: string;
}

function splitAddress(pageURL: string | undefined): ChipAddress {
  if (!pageURL) return { host: null, path: "" };
  try {
    const url = new URL(pageURL);
    return { host: url.host || null, path: url.pathname === "/" ? "" : url.pathname };
  } catch {
    return { host: null, path: "" };
  }
}
