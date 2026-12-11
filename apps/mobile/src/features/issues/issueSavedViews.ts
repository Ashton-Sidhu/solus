import type { IssueSavedViewScope } from "@solus-mobile/features/preferences/device-preference-fields";

export function issueViewMatches(view: IssueSavedViewScope, scope: IssueSavedViewScope) {
  const key = (value: IssueSavedViewScope) =>
    JSON.stringify([
      value.query.trim(),
      value.state,
      value.involvement,
      value.sort,
      [...value.labels].sort(),
      value.assignee?.login ?? null,
    ]);
  return key(view) === key(scope);
}
