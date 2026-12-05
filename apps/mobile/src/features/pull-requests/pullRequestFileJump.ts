
type Listener = (path: string) => void;
const listeners = new Map<string, Set<Listener>>();


export function requestPullRequestFileJump(
  routes: ReadonlyArray<{ readonly key: string; readonly name: string }>,
  path: string,
): void {
  const target = routes.findLast((route) => route.name === "PullRequestFile");
  if (!target) return;
  for (const listener of listeners.get(target.key) ?? []) listener(path);
}

export function subscribePullRequestFileJump(routeKey: string, listener: Listener): () => void {
  let scoped = listeners.get(routeKey);
  if (!scoped) listeners.set(routeKey, (scoped = new Set()));
  scoped.add(listener);
  return () => {
    scoped.delete(listener);
    if (scoped.size === 0) listeners.delete(routeKey);
  };
}
