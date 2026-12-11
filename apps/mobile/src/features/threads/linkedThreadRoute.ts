export type LinkedThreadRouteParams = {
  readonly viaEnvironmentId: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly label: string;
  readonly title?: string;
  readonly parentSessionId?: string;
};

export const linkedThreadRouteParams = (
  thread: { readonly environmentId: string; readonly threadId: string },
  linked: { readonly viaEnvironmentId: string; readonly label: string; readonly parentSessionId?: string },
  title: string | null,
): LinkedThreadRouteParams => ({
  viaEnvironmentId: linked.viaEnvironmentId,
  environmentId: thread.environmentId,
  threadId: thread.threadId,
  label: linked.label,
  ...(linked.parentSessionId === undefined ? {} : { parentSessionId: linked.parentSessionId }),
  ...(title === null ? {} : { title }),
});
