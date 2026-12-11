import type { PullRequestRevision } from "@solus-mobile/features/prs/pull-request-diffs";
import { useMemo } from "react";

import { solus } from "../../runtime";
import type { NativeReviewDiffFile } from "../diffs/nativeReviewDiffTypes";
import type { ReviewParsedDiff } from "../review/reviewModel";
import {
  createPullRequestDiffHighlightCache,
  createPullRequestDiffHighlightFiles,
  type FetchDiffContents,
} from "./pullRequestDiffHighlightFiles";
import type { PullRequestDiffParams } from "./pullRequestRef";

export function usePullRequestDiffHighlightFiles(
  params: PullRequestDiffParams,
  revision: PullRequestRevision | null,
  parsed: ReviewParsedDiff,
  files: ReadonlyArray<NativeReviewDiffFile>,
  canReadContents: boolean,
) {
  const { environmentId: hostId, projectId: projectPath, number, commit } = params;
  const baseSha = revision?.baseSha;
  const headSha = revision?.headSha;
  const scope = JSON.stringify([hostId, projectPath, number, commit ?? "", baseSha, headSha]);
  const fetchContents = useMemo((): FetchDiffContents | null => {
    if (!canReadContents || baseSha === undefined || headSha === undefined) return null;
    const ref = { hostId, projectPath, number, ...(commit ? { commitSha: commit } : {}) };
    return (file) => solus.pullRequestDiffs.fileContents(ref, { baseSha, headSha }, file);
  }, [canReadContents, hostId, projectPath, number, commit, baseSha, headSha]);
  const cache = useMemo(createPullRequestDiffHighlightCache, [scope]);
  return useMemo(
    () => createPullRequestDiffHighlightFiles(scope, parsed, files, fetchContents, cache),
    [scope, parsed, files, fetchContents, cache],
  );
}
