import { useNavigation, useRoute, StackActions } from "@react-navigation/native";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import {
  type PullRequestContext,
  linkedPullRequestDestination,
  nativePullRequestDestination,
} from "../lib/pullRequestNavigation";
import { tryOpenWebLink } from "../lib/openExternalUrl";
import { folderChoices, hostRows } from "../features/layout/workspace/host-stores";
import { solus } from "../runtime";

let linkNavigationId = 0;
const nextLinkNavigationId = () => ++linkNavigationId;

function hostFolders(hostId: string) {
  return hostRows.row(hostId)?.readiness === "ready"
    ? folderChoices.choicesOf(hostId).map((choice) => choice.folder)
    : [];
}

export function useNavigateToPullRequest(options?: { readonly replace?: boolean }) {
  const navigation = useNavigation();
  const replace = options?.replace;
  return async (url: string, context: PullRequestContext | null) => {
    const destination =
      linkedPullRequestDestination(url, context) ??
      nativePullRequestDestination(url, context, context ? hostFolders(context.environmentId) : []);
    if (!destination) return tryOpenWebLink(url, "pull-request");
    const params = {
      ...destination,
      ...(destination.navigationUrl ? { navigationId: nextLinkNavigationId() } : {}),
    };
    if (replace) navigation.dispatch(StackActions.replace("PullRequest", params));
    else navigation.dispatch(StackActions.push("PullRequest", params));
    return true;
  };
}

export function useOpenPullRequest(options?: {
  readonly replace?: boolean;
  readonly context?: PullRequestContext;
}) {
  const route = useRoute();
  const routeContext = route.params as
    | {
        environmentId?: string | string[];
        projectId?: string | string[];
        threadId?: string | string[];
      }
    | undefined;
  const first = (value: string | string[] | undefined) => {
    const text = Array.isArray(value) ? value[0] : value;
    return text?.trim() ? text : undefined;
  };
  const hostId = options?.context?.environmentId ?? first(routeContext?.environmentId);
  const sessionId = first(routeContext?.threadId);
  const navigateToPullRequest = useNavigateToPullRequest({ replace: options?.replace });
  return (url: string) => {
    const folderPath =
      options?.context?.projectId ??
      first(routeContext?.projectId) ??
      (hostId && sessionId
        ? solus.sessionList.row(threadKey(hostId, sessionId))?.placement.folderPath
        : undefined);
    const context =
      options?.context ??
      (hostId && folderPath ? { environmentId: hostId, projectId: folderPath } : null);
    return navigateToPullRequest(url, context);
  };
}
