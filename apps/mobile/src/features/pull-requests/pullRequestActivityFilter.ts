import type { PullRequestDetail } from "@solus-mobile/features/prs/pull-request-directory";
import type { PrCommentActivityItem, PrConversationItem } from "@solus/contracts/providers";

export interface ActivityFilter {
  readonly kind: "all" | "comments" | "commits";
  readonly resolved: boolean;
  readonly newestFirst: boolean;
}

export const DEFAULT_ACTIVITY_FILTER: ActivityFilter = {
  kind: "all",
  resolved: false,
  newestFirst: true,
};

function isComment(item: PrConversationItem): item is PrCommentActivityItem {
  return item.kind !== "label";
}

function eventCount(detail: PullRequestDetail) {
  return (
    detail.comments.filter(isComment).length +
    detail.threads.length +
    detail.overview.commits.length
  );
}

export function filterPullRequestActivity(detail: PullRequestDetail, filter: ActivityFilter) {
  const comments =
    filter.kind === "commits"
      ? []
      : detail.comments.filter(
          (item) => isComment(item) && (filter.resolved || item.reviewState !== "DISMISSED"),
        );
  const threads =
    filter.kind === "commits"
      ? []
      : detail.threads.filter((thread) => filter.resolved || !thread.isResolved);
  const commits = filter.kind === "comments" ? [] : detail.overview.commits;
  const activity: PullRequestDetail = {
    ...detail,
    comments,
    threads,
    overview: { ...detail.overview, commits },
  };
  return { activity, hiddenCount: eventCount(detail) - eventCount(activity) };
}
