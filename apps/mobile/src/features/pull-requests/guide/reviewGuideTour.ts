import type { FileDiffMetadata } from "@pierre/diffs";
import type { GuideFileRef, GuideSection, ReviewGuide } from "@solus/contracts/review";

export interface GuideExcerpt {
  readonly path: string;
  readonly side: "old" | "new";
  readonly start: number;
  readonly end: number;
}

const sortedSections = new WeakMap<ReviewGuide, readonly GuideSection[]>();

export function guideSections(guide: ReviewGuide): readonly GuideSection[] {
  let sections = sortedSections.get(guide);
  if (!sections) {
    sections = [...guide.sections].sort((a, b) => a.order - b.order);
    sortedSections.set(guide, sections);
  }
  return sections;
}

export function stepTourPosition(current: number, delta: 1 | -1, stopCount: number): number {
  return Math.max(Math.min(current + delta, stopCount - 1), 0);
}

export function sectionFilePaths(section: {
  readonly files: readonly Pick<GuideFileRef, "path">[];
}): ReadonlyArray<string> {
  return [...new Set(section.files.map((file) => file.path))];
}

export function sectionExcerpts(section: Pick<GuideSection, "files">): readonly GuideExcerpt[] {
  return section.files.flatMap(({ path, hunks }) => {
    const ranges: GuideExcerpt[] = [];
    for (const hunk of hunks?.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm) ?? []) {
      const removed = Number(hunk[4] ?? 1) === 0;
      const start = Number(hunk[removed ? 1 : 3]);
      const count = Number(hunk[removed ? 2 : 4] ?? 1);
      if (start > 0 && count > 0)
        ranges.push({ path, side: removed ? "old" : "new", start, end: start + count - 1 });
    }
    return ranges;
  });
}

export interface DiffRow {
  readonly kind: "context" | "addition" | "deletion";
  readonly oldLine: number | null;
  readonly newLine: number | null;
  readonly oldAt: number;
  readonly newAt: number;
  readonly text: string;
  readonly hunk: number;
}

export function fileDiffRows(file: FileDiffMetadata): ReadonlyArray<DiffRow> {
  const rows: DiffRow[] = [];
  file.hunks.forEach((hunk, hunkIndex) => {
    let oldAt = hunk.deletionStart;
    let newAt = hunk.additionStart;
    for (const content of hunk.hunkContent) {
      if (content.type === "context") {
        for (let offset = 0; offset < content.lines; offset += 1) {
          rows.push({
            kind: "context",
            oldLine: oldAt,
            newLine: newAt,
            oldAt,
            newAt,
            text: file.additionLines[content.additionLineIndex + offset] ?? "",
            hunk: hunkIndex,
          });
          oldAt += 1;
          newAt += 1;
        }
        continue;
      }
      for (let offset = 0; offset < content.deletions; offset += 1) {
        rows.push({
          kind: "deletion",
          oldLine: oldAt,
          newLine: null,
          oldAt,
          newAt,
          text: file.deletionLines[content.deletionLineIndex + offset] ?? "",
          hunk: hunkIndex,
        });
        oldAt += 1;
      }
      for (let offset = 0; offset < content.additions; offset += 1) {
        rows.push({
          kind: "addition",
          oldLine: null,
          newLine: newAt,
          oldAt,
          newAt,
          text: file.additionLines[content.additionLineIndex + offset] ?? "",
          hunk: hunkIndex,
        });
        newAt += 1;
      }
    }
  });
  return rows;
}

export function excerptRows(
  rows: ReadonlyArray<DiffRow>,
  excerpt: Pick<GuideExcerpt, "side" | "start" | "end">,
): ReadonlyArray<DiffRow> {
  const lineOf = (row: DiffRow) => (excerpt.side === "new" ? row.newLine : row.oldLine);
  const inRange = (row: DiffRow) => {
    const line = lineOf(row);
    return line !== null && line >= excerpt.start && line <= excerpt.end;
  };
  let first = rows.findIndex(inRange);
  if (first === -1) return [];
  let last = rows.findLastIndex(inRange);
  const sameHunk = (index: number, anchor: number) => rows[index]?.hunk === rows[anchor]?.hunk;
  if (excerpt.side === "new" && rows[first]?.kind === "addition") {
    while (first > 0 && rows[first - 1]?.kind === "deletion" && sameHunk(first - 1, first)) {
      first -= 1;
    }
  }
  if (excerpt.side === "old" && rows[last]?.kind === "deletion") {
    while (
      last < rows.length - 1 &&
      rows[last + 1]?.kind === "addition" &&
      sameHunk(last + 1, last)
    ) {
      last += 1;
    }
  }
  return rows.slice(first, last + 1);
}

const ROW_PREFIX = { context: " ", addition: "+", deletion: "-" } as const;

export function rowsToPatch(
  path: string,
  previousPath: string,
  rows: ReadonlyArray<DiffRow>,
): string {
  if (rows.length === 0) return "";
  const lines = [
    `diff --git a/${previousPath} b/${path}`,
    `--- a/${previousPath}`,
    `+++ b/${path}`,
  ];
  let start = 0;
  while (start < rows.length) {
    let end = start;
    while (end + 1 < rows.length && rows[end + 1]?.hunk === rows[start]?.hunk) end += 1;
    const group = rows.slice(start, end + 1);
    const head = group[0]!;
    const oldCount = group.filter((row) => row.oldLine !== null).length;
    const newCount = group.filter((row) => row.newLine !== null).length;
    const oldStart = oldCount === 0 ? Math.max(head.oldAt - 1, 0) : head.oldAt;
    const newStart = newCount === 0 ? Math.max(head.newAt - 1, 0) : head.newAt;
    lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const row of group) {
      lines.push(`${ROW_PREFIX[row.kind]}${row.text.replace(/\n$/, "")}`);
      if (!row.text.endsWith("\n")) lines.push("\\ No newline at end of file");
    }
    start = end + 1;
  }
  return `${lines.join("\n")}\n`;
}
