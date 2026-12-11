import type { PullRequestSavedViewScope } from "@solus-mobile/features/preferences/device-preference-fields";
import type { PullRequestListPreferences } from "@solus-mobile/features/workspace/list-preferences";

const sortedLabelGroups = (groups: readonly (readonly string[])[] | undefined) =>
  groups
    ?.map((group) => [...group].sort())
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

const viewKey = ({ query, list, projectId }: PullRequestSavedViewScope) =>
  JSON.stringify([
    query.trim(),
    list.state,
    list.hostId,
    list.project?.hostId ?? null,
    list.project?.projectPath ?? null,
    projectId,
    list.involvement,
    list.sort,
    list.filters.guide ?? null,
    list.filters.lens ?? null,
    list.filters.draft ?? null,
    list.filters.review ?? null,
    list.filters.checks ?? null,
    list.filters.author ?? null,
    sortedLabelGroups(list.filters.labels) ?? null,
    list.filters.excludedLabels ? [...list.filters.excludedLabels].sort() : null,
  ]);

export function pullRequestViewMatches(
  view: PullRequestSavedViewScope,
  scope: PullRequestSavedViewScope,
) {
  return viewKey(view) === viewKey(scope);
}

export function pullRequestSavedViewScope(
  list: PullRequestListPreferences,
  solusProjectId: string | null,
  query: string,
): PullRequestSavedViewScope {
  return { query, list, projectId: list.project ? null : solusProjectId };
}
