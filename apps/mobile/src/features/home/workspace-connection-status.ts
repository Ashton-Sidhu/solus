import type { HostsSummary } from "@solus-mobile/features/workspace/hosts-state";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export interface WorkspaceConnectionStatusPresentation {
  readonly label: string;
  readonly showsProgress: boolean;
}

function shouldShowWorkspaceConnectionStatus(summary: HostsSummary): boolean {
  if (summary.network === "offline") return true;
  if (summary.hasReadyHost) return summary.isSessionListSyncing;
  return (
    summary.problem !== null ||
    summary.waitingHosts.length > 0 ||
    summary.isSessionListPending ||
    summary.hasSessionList
  );
}

function workspaceConnectionStatusLabel(summary: HostsSummary, resolve: MessageResolver): string {
  if (summary.network === "offline") return resolve(msg("You are offline"));
  if (summary.hasReadyHost && summary.isSessionListSyncing) {
    return summary.hasSessionList
      ? resolve(msg("Syncing threads..."))
      : resolve(msg("Loading threads..."));
  }
  if (summary.waitingHosts.length === 1) {
    return resolve(
      msg("Reconnecting to {environment}", {
        environment: summary.waitingHosts[0]!.label,
      }),
    );
  }
  if (summary.waitingHosts.length > 1) {
    return resolve(
      msg(
        "{count, plural, one {Reconnecting {count} environment} other {Reconnecting {count} environments}}",
        { count: summary.waitingHosts.length },
      ),
    );
  }
  if (summary.problem !== null) return summary.problem;
  if (summary.isSessionListPending) {
    return summary.hasSessionList
      ? resolve(msg("Syncing threads..."))
      : resolve(msg("Loading threads..."));
  }
  return resolve(msg("Not connected"));
}

export function workspaceConnectionStatusPresentation(
  summary: HostsSummary,
  resolve: MessageResolver = m,
): WorkspaceConnectionStatusPresentation | null {
  if (!shouldShowWorkspaceConnectionStatus(summary)) return null;
  return {
    label: workspaceConnectionStatusLabel(summary, resolve),
    showsProgress:
      summary.network !== "offline" &&
      (summary.hasReadyHost || summary.problem === null) &&
      (summary.waitingHosts.length > 0 || summary.isSessionListPending),
  };
}
