import { isWaitingForSessions, type HostsSummary } from "@solus-mobile/features/workspace/hosts-state";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export interface HomeEmptyState {
  readonly title: string;
  readonly detail: string;
  readonly loading: boolean;
  readonly showsAddEnvironment: boolean;
}

export function isHostsUnavailable(summary: HostsSummary): boolean {
  return (
    summary.hostCount > 0 &&
    (summary.network === "offline" || (!summary.hasReadyHost && summary.waitingHosts.length === 0))
  );
}

export function deriveHomeEmptyState(
  summary: HostsSummary,
  folderCount: number,
  resolve: MessageResolver = m,
): HomeEmptyState {
  const emptyState = deriveEmptyState(summary, folderCount, resolve);
  return {
    ...emptyState,
    showsAddEnvironment: !emptyState.loading && !summary.hasReadyHost,
  };
}

function deriveEmptyState(
  summary: HostsSummary,
  folderCount: number,
  resolve: MessageResolver,
): Omit<HomeEmptyState, "showsAddEnvironment"> {
  if (summary.isLoading) {
    return {
      title: resolve(msg("Loading environments")),
      detail: resolve(msg("Checking saved environments on this device.")),
      loading: true,
    };
  }

  if (summary.sessionListError && !isWaitingForSessions(summary)) {
    return {
      title: resolve(msg("Couldn’t load threads")),
      detail: summary.sessionListError,
      loading: false,
    };
  }

  if (summary.hostCount === 0) {
    return {
      title: resolve(msg("No environments connected")),
      detail: resolve(msg("Add an environment to load projects and start coding sessions.")),
      loading: false,
    };
  }

  if (isHostsUnavailable(summary) && !summary.hasSessionList) {
    return {
      title: resolve(msg("Environment unavailable")),
      detail:
        summary.problem ??
        resolve(
          msg(
            "The saved environment is offline. Check the URL or start the environment, then retry.",
          ),
        ),
      loading: false,
    };
  }

  if (isWaitingForSessions(summary)) {
    return {
      title: summary.hasReadyHost
        ? resolve(msg("Loading threads"))
        : resolve(msg("Connecting to environment")),
      detail: resolve(msg("Loading projects and threads from the saved environment.")),
      loading: true,
    };
  }

  if (folderCount === 0 && summary.hasSessionList) {
    return {
      title: resolve(msg("No projects found")),
      detail: resolve(msg("The connected environment did not report any projects.")),
      loading: false,
    };
  }

  return {
    title: resolve(msg("No threads yet")),
    detail: resolve(
      msg("Create a task to start a new coding runtime in one of your connected projects."),
    ),
    loading: false,
  };
}
