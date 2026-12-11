import type { PrMergeMethod, PrStateAction, PullRequest } from "@solus/contracts/providers";
import { hasMergeConflicts } from "@solus-mobile/features/prs/lib/pull-request-permissions";
import { msg } from "gt-react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { m, type MessageResolver } from "../../i18n/messages";
import { PullRequestGlyph } from "./pullRequestGlyphs";

export type SupportedPullRequestAction =
  | PrStateAction
  | "merge"
  | "enable-auto-merge"
  | "disable-auto-merge"
  | "approve-workflows";

export const MERGE_METHODS = {
  squash: {
    title: msg("Squash and merge"),
    description: msg("Combine the commits into one commit."),
  },
  merge: {
    title: msg("Create a merge commit"),
    description: msg("Keep the commits and add a merge commit."),
  },
  rebase: {
    title: msg("Rebase and merge"),
    description: msg("Add the commits without a merge commit."),
  },
} as const satisfies Record<PrMergeMethod, { title: string; description: string }>;

export function mergeMethodKind(method: PrMergeMethod | null) {
  return method ?? "other";
}

export function pullRequestActionLabel(
  action: SupportedPullRequestAction,
  resolve: MessageResolver = m,
): string {
  switch (action) {
    case "merge":
      return resolve(msg("Merge pull request"));
    case "ready":
      return resolve(msg("Mark ready for review"));
    case "draft":
      return resolve(msg("Convert to draft"));
    case "close":
      return resolve(msg("Close pull request"));
    case "reopen":
      return resolve(msg("Reopen pull request"));
    case "enable-auto-merge":
      return resolve(msg("Enable auto-merge"));
    case "disable-auto-merge":
      return resolve(msg("Disable auto-merge"));
    case "approve-workflows":
      return resolve(msg("Approve workflows"));
  }
}

export const PR_ACTION_ICONS = {
  merge: PullRequestGlyph.merged,
  ready: "checkmark.circle",
  draft: "pencil",
  close: "xmark",
  reopen: "arrow.clockwise",
  "enable-auto-merge": "clock",
  "disable-auto-merge": "xmark",
  "approve-workflows": "checkmark",
} as const satisfies Record<SupportedPullRequestAction, AppSymbolName>;

export function mergeUnavailableReason(
  pr: PullRequest,
  writable: boolean,
  resolve: MessageResolver = m,
) {
  if (pr.state === "merged") return resolve(msg("This pull request has been merged."));
  if (pr.state === "closed") return resolve(msg("Reopen this pull request before merging."));
  if (!writable) return resolve(msg("This connection is read-only."));
  if (!pr.capabilities.actions.includes("merge"))
    return resolve(msg("This host does not support merging here."));
  if (!pr.viewerPermissions.actions.includes("merge"))
    return resolve(msg("Your account cannot merge this pull request."));
  if (pr.draft) return resolve(msg("Mark this draft ready for review before merging."));
  if (hasMergeConflicts(pr)) return resolve(msg("Resolve the branch conflicts before merging."));
  if (!pr.capabilities.mergeMethods.length)
    return resolve(msg("This repository has no available merge methods."));
  return null;
}

export const openOnProviderLabel = (resolve: MessageResolver = m) =>
  resolve(msg("Open on {provider}", { provider: "GitHub" }));
