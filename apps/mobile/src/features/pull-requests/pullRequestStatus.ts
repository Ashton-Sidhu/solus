import type { CheckItem } from "@solus/contracts/checks-types";
import type {
  PrCommentActivityItem,
  PrCommit,
  PrConversationItem,
  PrReviewer,
  PullRequest,
} from "@solus/contracts/providers";
import { hasMergeConflicts, prListStatus } from "@solus/client-core/pr-list-status";
import { msg } from "gt-react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { m, type MessageResolver } from "../../i18n/messages";
import { PullRequestGlyph } from "./pullRequestGlyphs";

const STATES = {
  open: {
    label: msg("Open", { $context: "pull request state" }),
    icon: PullRequestGlyph.pullRequest,
    tint: "accent-adaptive-emerald-600-400",
    text: "text-adaptive-emerald-600-400",
    background: "bg-adaptive-emerald-500-a12-a16",
  },
  merged: {
    label: msg("Merged", { $context: "pull request state" }),
    icon: PullRequestGlyph.merged,
    tint: "accent-adaptive-violet-600-400",
    text: "text-adaptive-violet-600-400",
    background: "bg-adaptive-violet-500-a12-a16",
  },
  closed: {
    label: msg("Closed", { $context: "pull request state" }),
    icon: PullRequestGlyph.closed,
    tint: "accent-danger-foreground",
    text: "text-danger-foreground",
    background: "bg-danger",
  },
  draft: {
    label: msg("Draft", { $context: "pull request state" }),
    icon: PullRequestGlyph.draft,
    tint: "accent-icon-muted",
    text: "text-foreground-muted",
    background: "bg-grouped-card",
  },
} satisfies Record<
  string,
  { label: string; icon: AppSymbolName; tint: string; text: string; background: string }
>;

type PullRequestState = PullRequest["state"];

export function pullRequestStatus(
  pr: { readonly state: PullRequestState; readonly isDraft: boolean },
  resolve: MessageResolver = m,
) {
  const status = STATES[pr.isDraft && pr.state === "open" ? "draft" : pr.state];
  return { ...status, label: resolve(status.label) };
}

const listStatusLabels = {
  failing: msg("Checks failing"),
  "changes-requested": msg("Changes requested"),
  draft: STATES.draft.label,
  "your-review": msg("Your review"),
  pending: msg("Checks running"),
  "review-required": msg("Review required"),
  queued: msg("In merge queue"),
  behind: msg("Branch out of date"),
  blocked: msg("Merge blocked"),
  ready: msg("Ready to merge"),
  approved: msg("Approved", { $context: "review status badge" }),
  passing: msg("Checks passing"),
};

export function pullRequestListStatus(pr: PullRequest, resolve: MessageResolver = m) {
  const status = prListStatus(pr);
  if (!status) return null;
  if (status === "conflict") {
    const branch = pr.baseRef || pr.defaultBranch;
    return branch ? resolve(msg("Conflicts with {branch}", { branch })) : resolve(msg("Has conflicts"));
  }
  return resolve(listStatusLabels[status]);
}

export type CheckKind =
  | "success"
  | "failure"
  | "action-required"
  | "pending"
  | "cancelled"
  | "skipped"
  | "neutral";

export function checkKind(check: Pick<CheckItem, "inFlight" | "conclusion">): CheckKind {
  if (check.inFlight || check.conclusion === null) return "pending";
  switch (check.conclusion) {
    case "success":
      return "success";
    case "failure":
    case "timed_out":
      return "failure";
    case "action_required":
      return "action-required";
    case "cancelled":
      return "cancelled";
    case "skipped":
      return "skipped";
    case "neutral":
    case "stale":
      return "neutral";
  }
}

export function checkStatus(kind: CheckKind, resolve: MessageResolver = m) {
  switch (kind) {
    case "success":
      return {
        label: resolve(msg("Passed", { $context: "CI check status" })),
        icon: "checkmark.circle",
        tint: "accent-adaptive-emerald-600-400",
      } as const;
    case "failure":
      return {
        label: resolve(msg("Failed", { $context: "CI check status" })),
        icon: "exclamationmark.circle",
        tint: "accent-danger-foreground",
      } as const;
    case "action-required":
      return {
        label: resolve(msg("Action required", { $context: "CI check status" })),
        icon: "exclamationmark.circle",
        tint: "accent-warning-foreground",
      } as const;
    case "pending":
      return {
        label: resolve(msg("Pending", { $context: "CI check status" })),
        icon: "clock",
        tint: "accent-warning-foreground",
      } as const;
    case "cancelled":
      return {
        label: resolve(msg("Cancelled", { $context: "CI check status" })),
        icon: "minus",
        tint: "accent-icon-muted",
      } as const;
    case "skipped":
      return {
        label: resolve(msg("Skipped", { $context: "CI check status" })),
        icon: "slash.circle",
        tint: "accent-icon-muted",
      } as const;
    case "neutral":
      return {
        label: resolve(msg("Neutral", { $context: "CI check status" })),
        icon: "minus",
        tint: "accent-icon-muted",
      } as const;
  }
}

export function isFailingCheck(check: Pick<CheckItem, "inFlight" | "conclusion">) {
  const kind = checkKind(check);
  return kind === "failure" || kind === "cancelled";
}

export function pullRequestChecksSummary(
  checks: readonly CheckItem[],
  approvals: number,
  resolve: MessageResolver = m,
) {
  const kinds = checks.map(checkKind);
  const failed = kinds.filter((kind) => kind === "failure" || kind === "cancelled").length;
  const required = kinds.filter((kind) => kind === "action-required").length;
  const pending = kinds.filter((kind) => kind === "pending").length;
  const passed = kinds.filter((kind) => kind === "success").length;
  const total = checks.length;
  const count = total ? resolve(msg("{passed} of {total}", { passed, total })) : undefined;
  if (failed) {
    const failing = resolve(
      msg("{count, plural, one {{count} check failing} other {{count} checks failing}}", {
        count: failed,
      }),
    );
    return {
      label: failing,
      title: failing,
      count,
      icon: "exclamationmark.circle",
      tint: "accent-danger-foreground",
    } as const;
  }
  if (approvals)
    return {
      label: resolve(
        msg(
          "{count, plural, one {{count} workflow waiting for approval} other {{count} workflows waiting for approval}}",
          { count: approvals },
        ),
      ),
      title: resolve(msg("Workflows need approval")),
      count: resolve(
        msg("{count, plural, one {{count} waiting} other {{count} waiting}}", { count: approvals }),
      ),
      icon: "exclamationmark.shield",
      tint: "accent-warning-foreground",
    } as const;
  if (required)
    return {
      label: resolve(
        msg("{count, plural, one {{count} needs attention} other {{count} need attention}}", {
          count: required,
        }),
      ),
      title: resolve(msg("Checks need attention")),
      count: resolve(
        msg("{count, plural, one {{count} awaiting action} other {{count} awaiting action}}", {
          count: required,
        }),
      ),
      icon: "exclamationmark.circle",
      tint: "accent-warning-foreground",
    } as const;
  if (pending)
    return {
      label: resolve(
        msg("{count, plural, one {{count} pending} other {{count} pending}}", { count: pending }),
      ),
      title: resolve(msg("Checks running")),
      count: resolve(
        msg("{count, plural, one {{count} pending} other {{count} pending}}", { count: pending }),
      ),
      icon: "clock",
      tint: "accent-warning-foreground",
    } as const;
  if (passed)
    return {
      label: resolve(msg("{passed} of {total} passed", { passed, total })),
      title:
        passed === total ? resolve(msg("All checks passed")) : resolve(msg("Checks completed")),
      count,
      icon: "checkmark.circle",
      tint: "accent-adaptive-emerald-600-400",
    } as const;
  return {
    label: total
      ? resolve(
          msg("{count, plural, one {{count} completed} other {{count} completed}}", {
            count: total,
          }),
        )
      : resolve(msg("No checks reported")),
    title: total ? resolve(msg("Checks completed")) : resolve(msg("No checks reported")),
    count,
    icon: "minus",
    tint: "accent-icon-muted",
  } as const;
}

export function normalizedReviewState(reviewState: string | null | undefined) {
  return reviewState?.toUpperCase().replaceAll("-", "_");
}

export type PullRequestReview = {
  readonly id: string;
  readonly login: string;
  readonly avatarUrl: string | null;
  readonly reviewState: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED";
  readonly createdAt: string;
  readonly outdated: boolean;
};

type ReviewState = PullRequestReview["reviewState"] | "DISMISSED";
type StatedReview = { readonly item: PrCommentActivityItem; readonly state: ReviewState };

function reviewStateOf(value: string | undefined): ReviewState | null {
  return value === "APPROVED" ||
    value === "CHANGES_REQUESTED" ||
    value === "COMMENTED" ||
    value === "DISMISSED"
    ? value
    : null;
}

function keepNewer(reviews: Map<string, StatedReview>, key: string, next: StatedReview) {
  const previous = reviews.get(key);
  if (!previous || Date.parse(next.item.createdAt) >= Date.parse(previous.item.createdAt))
    reviews.set(key, next);
}

export function pullRequestReviewSummary(
  reviewers: readonly PrReviewer[],
  comments: readonly PrConversationItem[],
  commits: readonly PrCommit[],
  resolve: MessageResolver = m,
) {
  const latest = new Map<string, StatedReview>();
  const commented = new Map<string, StatedReview>();
  for (const item of comments) {
    if (item.kind !== "review") continue;
    const state = reviewStateOf(normalizedReviewState(item.reviewState));
    if (!state) continue;
    keepNewer(state === "COMMENTED" ? commented : latest, item.author || item.id, { item, state });
  }
  const newestCommit = Math.max(0, ...commits.map((commit) => Date.parse(commit.committedAt)));
  const reviews = [
    ...latest.values(),
    ...[...commented.entries()].filter(([key]) => !latest.has(key)).map(([, review]) => review),
  ].flatMap(({ item, state }): PullRequestReview[] =>
    state === "DISMISSED"
      ? []
      : [
          {
            id: item.id,
            login: item.author,
            avatarUrl: item.authorAvatarUrl ?? null,
            reviewState: state,
            createdAt: item.createdAt,
            outdated: state === "APPROVED" && Date.parse(item.createdAt) < newestCommit,
          },
        ],
  );
  const requested = reviews.filter((review) => review.reviewState === "CHANGES_REQUESTED");
  const approved = reviews.filter(
    (review) => review.reviewState === "APPROVED" && !review.outdated,
  );
  if (requested.length)
    return {
      title: resolve(msg("Changes requested")),
      count: resolve(
        msg("{count, plural, one {{count} reviewer} other {{count} reviewers}}", {
          count: requested.length,
        }),
      ),
      icon: "xmark.circle.fill",
      tint: "accent-danger-foreground",
      reviews,
    } as const;
  if (approved.length)
    return {
      title:
        approved.length === 1 && approved[0]?.login
          ? resolve(msg("Approved by {login}", { login: approved[0].login }))
          : resolve(msg("Reviews approved")),
      count: resolve(
        msg("{count, plural, one {{count} approved} other {{count} approved}}", {
          count: approved.length,
        }),
      ),
      icon: "checkmark.circle",
      tint: "accent-adaptive-emerald-600-400",
      reviews,
    } as const;
  const commentedReviews = reviews.filter((review) => review.reviewState === "COMMENTED");
  if (commentedReviews.length && !reviewers.length)
    return {
      title: resolve(msg("Reviews")),
      count: resolve(
        msg("{count, plural, one {{count} commented} other {{count} commented}}", {
          count: commentedReviews.length,
        }),
      ),
      icon: "bubble.left",
      tint: "accent-icon-muted",
      reviews,
    } as const;
  return {
    title: reviewers.length ? resolve(msg("Awaiting review")) : resolve(msg("Request a review")),
    count: reviewers.length
      ? resolve(
          msg("{count, plural, one {{count} requested} other {{count} requested}}", {
            count: reviewers.length,
          }),
        )
      : resolve(msg("None assigned")),
    icon: "person.2",
    tint: "accent-icon-muted",
    reviews,
  } as const;
}

export function pullRequestBranchSummary(
  pr: Pick<PullRequest, "state" | "mergeable" | "mergeStateStatus" | "baseRef">,
  resolve: MessageResolver = m,
) {
  if (hasMergeConflicts(pr)) return resolve(msg("Has conflicts"));
  if (pr.mergeStateStatus === "behind")
    return resolve(msg("behind {branch}", { branch: pr.baseRef }));
  return pr.mergeable === true ? resolve(msg("No conflicts")) : resolve(msg("Not reported"));
}

