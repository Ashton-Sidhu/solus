import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { pullRequestShowResolvedPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { useState } from "react";
import { solus } from "../../runtime";
import { DEFAULT_ACTIVITY_FILTER, type ActivityFilter } from "./pullRequestActivityFilter";

export function usePullRequestActivityFilter(link: string | undefined) {
  const savedResolved = useDevicePreference(solus.devicePreferences, pullRequestShowResolvedPreference);
  const [view, setView] = useState(() => ({
    kind: link === "commits" ? ("commits" as const) : DEFAULT_ACTIVITY_FILTER.kind,
    newestFirst: DEFAULT_ACTIVITY_FILTER.newestFirst,
    showResolved: link === "timeline" ? true : null,
  }));
  const filter: ActivityFilter = {
    kind: view.kind,
    newestFirst: view.newestFirst,
    resolved: view.showResolved ?? savedResolved ?? DEFAULT_ACTIVITY_FILTER.resolved,
  };
  return {
    filter,
    setFilter: (next: ActivityFilter) => {
      const resolvedChanged = next.resolved !== filter.resolved;
      if (resolvedChanged) {
        solus.devicePreferences.set(pullRequestShowResolvedPreference, next.resolved);
      }
      setView((current) => ({
        kind: next.kind,
        newestFirst: next.newestFirst,
        showResolved: resolvedChanged ? null : current.showResolved,
      }));
    },
    showTimeline: () => setView((current) => ({ ...current, kind: "all", showResolved: true })),
    showCommits: () => setView((current) => ({ ...current, kind: "commits" })),
  };
}
