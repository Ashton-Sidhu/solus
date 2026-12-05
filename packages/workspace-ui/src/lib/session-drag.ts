import type { SessionReference } from "@solus/contracts/types";
import {
  parseSessionReferences,
  sessionReferenceHref,
  sessionReferenceMarkdown,
} from "@solus/contracts/session-link";
import { parseReferenceTokens } from "../components/editor/reference-tokens";

export const SESSION_DRAG_TYPE = "application/x-solus-session-refs";

interface DragData {
  readonly types: readonly string[];
  getData(format: string): string;
}

interface WritableDragData {
  setData(format: string, data: string): void;
  effectAllowed: DataTransfer["effectAllowed"];
}

export function writeSessionDrag(data: WritableDragData, references: readonly SessionReference[]): void {
  data.setData(SESSION_DRAG_TYPE, JSON.stringify(references));
  data.setData("text/uri-list", references.map(sessionReferenceHref).join("\r\n"));
  data.setData("text/plain", references.map(sessionReferenceMarkdown).join(" "));
  data.effectAllowed = "copyLink";
}

export function carriesSessionDrag(data: Pick<DragData, "types"> | null | undefined): boolean {
  return !!data && Array.from(data.types).includes(SESSION_DRAG_TYPE);
}

export function readSessionDrag(data: DragData | null | undefined): SessionReference[] {
  if (!data || !carriesSessionDrag(data)) return [];
  return parseSessionReferences(data.getData(SESSION_DRAG_TYPE));
}

export interface SessionDropInsertion {
  from: number;
  insert: string;
}

export function sessionDropInsertion(
  text: string,
  position: number,
  references: readonly SessionReference[],
): SessionDropInsertion | null {
  if (references.length === 0) return null;
  let from = Math.max(0, Math.min(position, text.length));
  const chip = parseReferenceTokens(text).find((range) => from > range.from && from < range.to);
  if (chip) from = chip.to;
  const before = from > 0 ? text[from - 1] : "";
  const leading = before && !/\s/.test(before) ? " " : "";
  return { from, insert: `${leading}${references.map(sessionReferenceMarkdown).join(" ")} ` };
}

const promptTargets = new Set<(references: readonly SessionReference[]) => boolean>();

export function referenceSessionsInPrompt(references: readonly SessionReference[]): boolean {
  for (const insert of promptTargets) if (insert(references)) return true;
  return false;
}

export function onReferenceSessionsRequest(
  insert: (references: readonly SessionReference[]) => boolean,
): () => void {
  promptTargets.add(insert);
  return () => promptTargets.delete(insert);
}
