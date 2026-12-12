import { useLocale, useMessages } from "gt-react-native";
import { useMemo } from "react";
import type { ReviewSectionPatch } from "@solus-mobile/features/review/lib/review-patches";
import { formatDiffCount } from "@solus-mobile/lib/source-control/diff-count";

import { parseReviewInlineComments, type ReviewCommentContext } from "./reviewCommentSelection";
import { getCachedNativeReviewDiffData } from "./nativeReviewDiffAdapter";
import {
  buildReviewParsedDiff,
  filterReviewParsedDiffToFolder,
  type ReviewParsedDiff,
  type ReviewRenderableFile,
} from "./reviewModel";

import type { MessageResolver } from "../../i18n/messages";
import { filterPullRequestTestFiles } from "../pull-requests/pullRequestFileFilters";
import { useHideTestFilesPreference } from "../pull-requests/usePullRequestFileFilter";

const EMPTY_INLINE_REVIEW_COMMENTS = Object.freeze([]);
const EMPTY_PARSED_DIFF: ReviewParsedDiff = { kind: "empty" };

const parsedByPatch = new WeakMap<
  ReviewSectionPatch,
  { readonly sectionId: string; readonly locale: string; readonly parsed: ReviewParsedDiff }
>();

function parsedPatch(
  patch: ReviewSectionPatch | null,
  sectionId: string,
  locale: string,
  resolve: MessageResolver,
): ReviewParsedDiff {
  if (patch === null || patch.diff === null) return EMPTY_PARSED_DIFF;
  const cached = parsedByPatch.get(patch);
  if (cached && cached.sectionId === sectionId && cached.locale === locale) return cached.parsed;
  const parsed = buildReviewParsedDiff(patch.diff, sectionId, resolve);
  parsedByPatch.set(patch, { sectionId, locale, parsed });
  return parsed;
}

function formatHeaderDiffSummary(parsedDiff: ReviewParsedDiff): {
  readonly additions: string | null;
  readonly deletions: string | null;
} {
  if (parsedDiff.kind !== "files") return { additions: null, deletions: null };
  return {
    additions: `+${formatDiffCount(parsedDiff.additions)}`,
    deletions: `−${formatDiffCount(parsedDiff.deletions)}`,
  };
}

const EMPTY_REVIEW_FILES: ReadonlyArray<ReviewRenderableFile> = [];

export function useReviewDiffData(input: {
  readonly includePath?: string;
  readonly sectionId: string;
  readonly patch: ReviewSectionPatch | null;
  readonly draftMessage: string;
  readonly draftContext: ReviewCommentContext | undefined;
  readonly repositoryFilter: { readonly folder: string; readonly folders: string } | null;
}) {
  const { draftMessage, draftContext, patch, sectionId: selectedSectionId } = input;
  const messages = useMessages();
  const locale = useLocale();
  const sectionDiff = parsedPatch(patch, selectedSectionId, locale, messages);
  const repositoryFolder = input.repositoryFilter?.folder ?? null;
  const repositoryFolders = input.repositoryFilter?.folders ?? "";
  const previewDiff = useMemo(
    () =>
      repositoryFolder === null
        ? sectionDiff
        : filterReviewParsedDiffToFolder(
            sectionDiff,
            repositoryFolder,
            repositoryFolders.split("\0"),
          ),
    [sectionDiff, repositoryFolder, repositoryFolders],
  );
  const hideTestFilesPreference = useHideTestFilesPreference();
  const { hideTestFiles } = hideTestFilesPreference;
  const parsedDiff = previewDiff;
  const headerDiffSummary = useMemo(() => formatHeaderDiffSummary(parsedDiff), [parsedDiff]);
  const inlineReviewComments = parseReviewInlineComments(draftMessage, draftContext, messages);
  const selectedSectionInlineComments = useMemo(() => {
    if (inlineReviewComments.length === 0) {
      return EMPTY_INLINE_REVIEW_COMMENTS;
    }
    return inlineReviewComments.filter((comment) => comment.sectionId === selectedSectionId);
  }, [inlineReviewComments, selectedSectionId]);
  const shownDiff = useMemo(
    () => filterPullRequestTestFiles(parsedDiff, hideTestFiles, input.includePath),
    [parsedDiff, hideTestFiles, input.includePath],
  );
  const fileFilter = {
    ...hideTestFilesPreference,
    parsed: shownDiff,
    hiddenCount:
      parsedDiff.kind === "files" && shownDiff.kind === "files"
        ? parsedDiff.fileCount - shownDiff.fileCount
        : 0,
  };
  const nativeReviewDiffData = getCachedNativeReviewDiffData({
    parsedDiff: fileFilter.parsed,
    comments: selectedSectionInlineComments,
  });
  const pendingReviewCommentCount = inlineReviewComments.length;

  return {
    parsedDiff: fileFilter.parsed,
    allFiles: parsedDiff.kind === "files" ? parsedDiff.files : EMPTY_REVIEW_FILES,
    fileFilter,
    sectionFiles:
      sectionDiff.kind === "files"
        ? sectionDiff.files
        : parsedDiff.kind === "files"
          ? parsedDiff.files
          : EMPTY_REVIEW_FILES,
    headerDiffSummary,
    nativeReviewDiffData,
    pendingReviewCommentCount,
  };
}
