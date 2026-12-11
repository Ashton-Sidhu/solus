import type { ReviewDraft } from "@solus-mobile/features/prs/lib/pull-request-review-draft";
import type { PullRequestParams } from "./pullRequestRef";

export function reviewDraftReplacement(draft: ReviewDraft, headSha: string | null, id?: string) {
  if (!id || headSha === null) return {};
  return draft.comments.some((comment) => comment.id === id && comment.headSha !== headSha)
    ? { draftId: id }
    : { resetOnReload: { replacingDraftId: undefined } };
}

export function pullRequestReviewKey(params: PullRequestParams) {
  return JSON.stringify([
    params.environmentId,
    params.projectId,
    params.host ?? "",
    params.repository,
    params.number,
  ]);
}
