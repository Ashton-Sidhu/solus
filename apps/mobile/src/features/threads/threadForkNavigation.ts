import { rootNavigationRef } from "../../lib/rootNavigation";

function shownPage() {
  const route = rootNavigationRef.isReady() ? rootNavigationRef.getCurrentRoute() : undefined;
  if (!route) return null;
  const params = route.params as { environmentId?: unknown; threadId?: unknown } | undefined;
  return JSON.stringify([route.key, route.name, params?.environmentId, params?.threadId]);
}

export function watchShownPage(): () => boolean {
  const shown = shownPage();
  return () => shown !== null && shownPage() === shown;
}
