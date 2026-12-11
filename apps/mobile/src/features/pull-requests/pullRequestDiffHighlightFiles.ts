import type { DiffFile } from "@solus-mobile/features/prs/pull-request-diffs";

import { createNativeReviewDiffSourceLoader } from "../diffs/nativeReviewDiffSource";
import {
  diffHighlightTraceHash,
  diffHighlightTraceId,
  traceDiffHighlight,
} from "../diffs/nativeReviewDiffTrace";
import type { NativeReviewDiffFile, NativeReviewDiffSource } from "../diffs/nativeReviewDiffTypes";
import type { ReviewParsedDiff, ReviewRenderableFile } from "../review/reviewModel";

export type FetchDiffContents = (file: DiffFile) => Promise<NativeReviewDiffSource>;

type SourceRequest = () => Promise<NativeReviewDiffSource>;

interface SourceSnapshot {
  readonly firstFile: ReviewRenderableFile;
  readonly scope: string;
  readonly load: ReturnType<typeof createNativeReviewDiffSourceLoader<SourceRequest>>;
  readonly requests: WeakMap<
    ReviewRenderableFile,
    { readonly completePatch: boolean; readonly request: SourceRequest }
  >;
}

export function createPullRequestDiffHighlightCache(): { snapshot?: SourceSnapshot } {
  return {};
}

export function createPullRequestDiffHighlightFiles(
  scope: string,
  parsed: ReviewParsedDiff,
  files: ReadonlyArray<NativeReviewDiffFile>,
  fetchContents: FetchDiffContents | null,
  cache = createPullRequestDiffHighlightCache(),
): ReadonlyArray<NativeReviewDiffFile> {
  if (parsed.kind !== "files" || !parsed.files[0]) return files;
  const byId = new Map(parsed.files.map((file) => [file.id, file]));
  traceDiffHighlight("source-target", { scope: diffHighlightTraceHash(scope) });
  const firstFile = parsed.files[0];
  let snapshot = cache.snapshot;
  if (!snapshot || snapshot.firstFile !== firstFile || snapshot.scope !== scope) {
    snapshot = {
      firstFile,
      scope,
      load: createNativeReviewDiffSourceLoader<SourceRequest>((request) => request()),
      requests: new WeakMap(),
    };
    cache.snapshot = snapshot;
  }
  const { load, requests } = snapshot;
  return files.map((nativeFile) => {
    const file = byId.get(nativeFile.id);
    if (!file) return nativeFile;
    const completePatch = parsed.notice === null && !!file.completePatchSource;
    if (!completePatch && !fetchContents) return nativeFile;
    const cached = requests.get(file);
    if (cached?.completePatch === completePatch)
      return { ...nativeFile, loadContents: (signal) => load(cached.request, signal) };
    const request: SourceRequest = async () => {
      if (completePatch && file.completePatchSource) return file.completePatchSource();
      traceDiffHighlight("source-params", {
        file: diffHighlightTraceId(file.id),
        oldPath: diffHighlightTraceHash(file.previousPath ?? file.path),
        newPath: diffHighlightTraceHash(file.path),
        changeType: file.changeType,
      });
      if (!fetchContents) throw new Error("This host cannot read file contents.");
      return fetchContents({
        changeType: file.changeType,
        oldPath: file.previousPath ?? file.path,
        newPath: file.path,
      });
    };
    requests.set(file, { completePatch, request });
    return { ...nativeFile, loadContents: (signal) => load(request, signal) };
  });
}
