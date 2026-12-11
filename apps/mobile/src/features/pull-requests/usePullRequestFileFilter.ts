import { useListened } from "@solus-mobile/app/app-context";
import { useMemo } from "react";

import { solus } from "../../runtime";
import type { ReviewParsedDiff } from "../review/reviewModel";
import {
  filterPullRequestTestFiles,
  filterPullRequestViewedFiles,
  hidesTestFiles,
  KINDS_WITHOUT_TESTS,
  viewedFilePaths,
} from "./pullRequestFileFilters";
import type { usePullRequestFilesViewed } from "./usePullRequestFilesViewed";

const PATH_SEPARATOR = "\0";

export function useHideTestFilesPreference() {
  const hideTestFiles = useListened(solus.diffFilter.changes, () =>
    hidesTestFiles(solus.diffFilter.current()),
  );
  return {
    hideTestFiles,
    toggle: () => solus.diffFilter.set(hideTestFiles ? null : [...KINDS_WITHOUT_TESTS]),
    showAll: () => solus.diffFilter.set(null),
  };
}

export function usePullRequestFileFilter(
  parsed: ReviewParsedDiff,
  viewed: ReturnType<typeof usePullRequestFilesViewed>,
  includePath?: string,
  keptPaths: readonly string[] = [],
) {
  const preference = useHideTestFilesPreference();
  const { hideTestFiles } = preference;
  const hideViewedPreference = useListened(
    solus.hideViewedFiles.changes,
    solus.hideViewedFiles.current,
  );
  const hideViewedFiles = viewed.supported && hideViewedPreference;
  const withoutTests = useMemo(
    () => filterPullRequestTestFiles(parsed, hideTestFiles, includePath),
    [parsed, hideTestFiles, includePath],
  );
  const { viewed: viewedPaths, hidden } = viewedFilePaths(
    withoutTests,
    (path) => viewed.supported && viewed.isViewed(path),
    (path) => path === includePath || keptPaths.includes(path) || viewed.toggledHere(path),
  );
  const hiddenViewedPaths = hideViewedFiles ? hidden : [];
  const hiddenViewedKey = hiddenViewedPaths.join(PATH_SEPARATOR);
  const visible = useMemo(
    () =>
      hiddenViewedKey
        ? filterPullRequestViewedFiles(withoutTests, new Set(hiddenViewedKey.split(PATH_SEPARATOR)))
        : withoutTests,
    [withoutTests, hiddenViewedKey],
  );
  const hiddenCount =
    parsed.kind === "files" && withoutTests.kind === "files"
      ? parsed.fileCount - withoutTests.fileCount
      : 0;
  return {
    ...preference,
    parsed: visible,
    hiddenCount,
    hideViewedFiles,
    viewedCount: viewedPaths.length,
    hiddenViewedCount: hiddenViewedPaths.length,
    canHideViewedFiles: viewed.supported && (viewedPaths.length > 0 || hideViewedFiles),
    toggleViewedFiles: () => solus.hideViewedFiles.set(!hideViewedFiles),
    showViewedFiles: () => solus.hideViewedFiles.set(false),
  };
}
