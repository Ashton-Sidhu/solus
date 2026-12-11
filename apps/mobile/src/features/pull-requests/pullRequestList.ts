import type { PullRequest } from "@solus/contracts/providers";
import { msg } from "gt-react-native";
import { m, type MessageResolver } from "../../i18n/messages";

export { pullRequestLabelColor } from "@solus-mobile/features/prs/lib/pull-request-list";

const FILTER_CHOICE_LIMIT = 100;

export function pullRequestFilterChoices(input: {
  readonly selected: readonly string[];
  readonly suggestions: readonly string[];
  readonly hosted: readonly string[];
  readonly query: string;
}): readonly string[] {
  const needle = input.query.trim().toLowerCase();
  const loaded = input.suggestions.filter((value) => value.toLowerCase().includes(needle));
  return distinctIgnoringCase([
    ...input.selected,
    ...loaded.slice(0, FILTER_CHOICE_LIMIT / 2),
    ...input.hosted,
    ...loaded.slice(FILTER_CHOICE_LIMIT / 2),
  ]).slice(0, FILTER_CHOICE_LIMIT);
}

export function distinctIgnoringCase(values: readonly string[]) {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const includesIgnoringCase = (values: readonly string[], value: string) =>
  values.some((held) => held.toLowerCase() === value.toLowerCase());

export function toggledPullRequestLabels(selected: readonly string[], label: string) {
  return includesIgnoringCase(selected, label)
    ? selected.filter((held) => held.toLowerCase() !== label.toLowerCase())
    : [...selected, label].slice(0, 10);
}

export function pullRequestListReviewStatus(
  pr: Pick<PullRequest, "reviewStatus" | "needsMyReview">,
  resolve: MessageResolver = m,
) {
  if (pr.reviewStatus === "changes-requested")
    return {
      label: resolve(msg("Changes", { $context: "review status badge: changes requested" })),
      accessibleLabel: resolve(msg("Changes requested")),
      icon: "person.fill.xmark",
      tint: "accent-danger-foreground",
    } as const;
  if (pr.reviewStatus === "approved")
    return {
      label: resolve(msg("Approved", { $context: "review status badge" })),
      accessibleLabel: resolve(msg("Reviews approved")),
      icon: "person.fill.checkmark",
      tint: "accent-adaptive-emerald-600-400",
    } as const;
  if (pr.needsMyReview)
    return {
      label: resolve(msg("Your review")),
      accessibleLabel: resolve(msg("Your review requested")),
      icon: "person.badge.clock",
      tint: "accent-warning-foreground",
    } as const;
  if (pr.reviewStatus === "review-required")
    return {
      label: resolve(msg("Review", { $context: "review status badge: review required" })),
      accessibleLabel: resolve(msg("Review required")),
      icon: "person.badge.clock",
      tint: "accent-icon-muted",
    } as const;
  return null;
}

export function pullRequestListDiffStatsLabel(
  pr: Pick<PullRequest, "additions" | "deletions">,
  resolve: MessageResolver = m,
) {
  return resolve(
    msg(
      "{additions, plural, one {{additions} addition} other {{additions} additions}}, {deletions, plural, one {{deletions} deletion} other {{deletions} deletions}}",
      { additions: pr.additions, deletions: pr.deletions },
    ),
  );
}
