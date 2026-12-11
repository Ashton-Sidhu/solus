import { changedFileKind, type ChangeKind } from "@solus/client-core/change-breakdown";
import { filterPullRequestFileKinds } from "@solus-mobile/features/prs/lib/pull-request-file-filters";
import type { ReviewParsedDiff } from "../review/reviewModel";

export const KINDS_WITHOUT_TESTS: readonly ChangeKind[] = ["code", "generated", "docs"];

export function isTestPath(path: string): boolean {
  const kind = changedFileKind(path);
  return kind === "tests" || kind === "mocks";
}

export function hidesTestFiles(kinds: readonly ChangeKind[] | null): boolean {
  return kinds !== null && !kinds.includes("tests") && !kinds.includes("mocks");
}

function keepFiles(parsed: ReviewParsedDiff, keep: (path: string) => boolean): ReviewParsedDiff {
  if (parsed.kind !== "files") return parsed;
  const files = parsed.files.filter((file) => keep(file.path));
  if (files.length === parsed.files.length) return parsed;
  return {
    ...parsed,
    files,
    fileCount: files.length,
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
  };
}

export function filterPullRequestTestFiles(
  parsed: ReviewParsedDiff,
  hideTestFiles: boolean,
  includePath?: string,
): ReviewParsedDiff {
  return filterPullRequestFileKinds(parsed, hideTestFiles ? KINDS_WITHOUT_TESTS : null, includePath);
}

export function viewedFilePaths(
  parsed: ReviewParsedDiff,
  isViewed: (path: string) => boolean,
  isKept: (path: string) => boolean,
) {
  const viewed =
    parsed.kind === "files" ? parsed.files.map((file) => file.path).filter(isViewed) : [];
  return { viewed, hidden: viewed.filter((path) => !isKept(path)) };
}

export function filterPullRequestViewedFiles(
  parsed: ReviewParsedDiff,
  hiddenPaths: ReadonlySet<string>,
): ReviewParsedDiff {
  return keepFiles(parsed, (path) => !hiddenPaths.has(path));
}
