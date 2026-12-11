import {
  draftRouteIdentity,
  isDraftThreadRoute,
  type NewTaskDraftRouteParams,
} from "./thread-route-state";

export function newTaskFlowKey(route: {
  readonly key: string;
  readonly params?: object;
}): string | undefined {
  const draft = (route.params as { draft?: NewTaskDraftRouteParams } | undefined)?.draft;
  return draft ? `${route.key}:${draftRouteIdentity(draft)}` : undefined;
}

interface NavigationRoutes {
  readonly routes: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly params?: object;
  }>;
}

export function liveNewTaskFlowKeys(state: NavigationRoutes): ReadonlySet<string> {
  return new Set(
    state.routes.flatMap((route) => {
      const flowKey = isDraftThreadRoute(route) ? newTaskFlowKey(route) : undefined;
      return flowKey === undefined ? [] : [flowKey];
    }),
  );
}
