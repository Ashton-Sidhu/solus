import { useListened } from "@solus-mobile/app/app-context";
import { useEffect } from "react";
import { solus } from "../../runtime";
import { usePullRequestRef, type PullRequestParams } from "./pullRequestRef";

export function usePullRequestReviewDraft(params: PullRequestParams) {
  const ref = usePullRequestRef(params);
  useEffect(() => {
    void solus.reviewDrafts.load(ref);
  }, [ref]);
  const draft = useListened(solus.reviewDrafts.changes, () => solus.reviewDrafts.draftOf(ref));
  const error = useListened(solus.reviewDrafts.changes, () => solus.reviewDrafts.saveError);
  return { ref, draft, error };
}
