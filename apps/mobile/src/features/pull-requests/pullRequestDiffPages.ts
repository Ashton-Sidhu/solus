import { orderDiffFilesForReview } from "@solus-mobile/lib/source-control/diff-file-order";
import type { PullRequestDiffPage } from "@solus-mobile/features/prs/lib/pull-request-diff-pages";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import {
  buildReviewParsedDiff,
  type ReviewParsedDiff,
  type ReviewRenderableFile,
} from "../review/reviewModel";

const EMPTY: ReviewParsedDiff = { kind: "empty" };

interface Parsed {
  readonly key: string;
  readonly parsed: ReviewParsedDiff;
}

const combinedParses = new WeakMap<readonly PullRequestDiffPage[], Parsed>();
const pageParses = new WeakMap<PullRequestDiffPage, Parsed>();

function parsePage(
  page: PullRequestDiffPage,
  key: string,
  scope: string,
  resolve: MessageResolver,
): ReviewParsedDiff {
  const kept = pageParses.get(page);
  if (kept?.key === key) return kept.parsed;
  let value = buildReviewParsedDiff(page.patch, `${scope}:${page.cursor ?? "first"}`, resolve);
  if (value.kind === "files" && page.omittedFileStats?.length) {
    const omittedFileStats = new Map(page.omittedFileStats.map((stat) => [stat.path, stat]));
    const files = value.files.map((file) => {
      const stat = omittedFileStats.get(file.path);
      if (!stat) return file;
      return {
        ...file,
        additions: stat.additions,
        deletions: stat.deletions,
        ...(file.rows.length === 0 ? { withheld: true } : {}),
      };
    });
    value = {
      ...value,
      files,
      additions: files.reduce((total, file) => total + file.additions, 0),
      deletions: files.reduce((total, file) => total + file.deletions, 0),
    };
  }
  pageParses.set(page, { key, parsed: value });
  return value;
}

export function parsedPullRequestDiff(
  pages: readonly PullRequestDiffPage[],
  scope: string,
  resolve: MessageResolver = m,
  locale = "",
): ReviewParsedDiff {
  if (pages.length === 0) return EMPTY;
  const key = JSON.stringify([scope, locale]);
  const kept = combinedParses.get(pages);
  if (kept?.key === key) return kept.parsed;
  const parsed = combinePullRequestDiffPages(
    pages.map((page) => parsePage(page, key, scope, resolve)),
    pages.some((page) => page.truncated),
    resolve,
  );
  combinedParses.set(pages, { key, parsed });
  return parsed;
}

function combinePullRequestDiffPages(
  parsed: readonly ReviewParsedDiff[],
  truncated: boolean,
  resolve: MessageResolver,
): ReviewParsedDiff {
  const files = orderDiffFilesForReview(
    parsed.flatMap((page) => (page.kind === "files" ? page.files : [])),
    (file) => file.path,
  );
  if (files.length === 0) return parsed[0] ?? EMPTY;
  return {
    kind: "files",
    files,
    fileCount: files.length,
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
    notice:
      truncated ||
      parsed.some((page) => page.kind === "raw" || (page.kind === "files" && page.notice !== null))
        ? resolve(
            msg(
              "Some file contents are unavailable. Open the pull request on GitHub to see the full changes.",
            ),
          )
        : null,
  };
}

export type WithheldFileLoad =
  | { readonly status: "loading" | "error" }
  | { readonly status: "loaded"; readonly page: PullRequestDiffPage };

const withheldFileParses = new WeakMap<
  PullRequestDiffPage,
  { readonly locale: string; readonly file: ReviewRenderableFile | null }
>();

function parseWithheldFile(
  page: PullRequestDiffPage,
  scope: string,
  resolve: MessageResolver,
  locale: string,
) {
  const cached = withheldFileParses.get(page);
  if (cached?.locale === locale) return cached.file;
  const parsed = buildReviewParsedDiff(page.patch, scope, resolve);
  const file =
    parsed.kind === "files" ? (parsed.files.find((entry) => entry.rows.length > 0) ?? null) : null;
  withheldFileParses.set(page, { locale, file });
  return file;
}

function withheldFileNotice(
  load: WithheldFileLoad | undefined,
  canLoad: boolean,
  resolve: MessageResolver,
): string {
  if (load === undefined) {
    return canLoad
      ? resolve(msg("Diff too large to display. Tap to load it."))
      : resolve(msg("Diff too large to display here."));
  }
  if (load.status === "loading") return resolve(msg("Loading diff…"));
  if (load.status === "error") return resolve(msg("Couldn't load this diff. Tap to try again."));
  return resolve(msg("No text diff for this file."));
}

export function withWithheldFiles(
  parsed: ReviewParsedDiff,
  loads: ReadonlyMap<string, WithheldFileLoad>,
  canLoad: boolean,
  scope: string,
  resolve: MessageResolver = m,
  locale = "",
): ReviewParsedDiff {
  if (parsed.kind !== "files" || !parsed.files.some((file) => file.withheld)) return parsed;
  const files = parsed.files.map((file): ReviewRenderableFile => {
    if (!file.withheld) return file;
    const load = loads.get(file.path);
    const loaded =
      load?.status === "loaded"
        ? parseWithheldFile(load.page, `${scope}:withheld:${file.path}`, resolve, locale)
        : null;
    if (loaded !== null) return { ...loaded, id: file.id };
    return {
      ...file,
      notice: withheldFileNotice(load, canLoad, resolve),
      noticeTone: "warning",
      noticeActionable: canLoad && (load === undefined || load.status === "error"),
    };
  });
  return {
    ...parsed,
    files,
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
  };
}
