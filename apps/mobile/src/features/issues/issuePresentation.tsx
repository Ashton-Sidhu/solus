import { useListened } from "@solus-mobile/app/app-context";
import { isIssueWriteRefused } from "@solus-mobile/features/issues/issue-records";
import {
  issueAccess,
  repositoryOfIssue,
  type IssueView,
} from "@solus-mobile/features/issues/lib/issue-view";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { keepEqual } from "@solus/client-core/keep-equal";
import type { IssueAssigneeCandidate, IssueSummary } from "@solus/contracts/task-types";
import { msg, useMessages } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { View } from "react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { m, type MessageResolver } from "../../i18n/messages";
import { solus } from "../../runtime";

const WRITE_REFUSED = msg(
  "This device isn't allowed to change source control on this environment.",
);

export function issueStatus(task: Pick<IssueSummary, "state" | "category">): {
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly tint: string;
  readonly text: string;
} {
  const label = task.state.name;
  if (task.category !== "done")
    return {
      label,
      icon: "git.issue",
      tint: "accent-adaptive-emerald-600-400",
      text: "text-adaptive-emerald-600-400",
    };
  return {
    label,
    icon: "git.issue.closed",
    tint: "accent-adaptive-violet-600-400",
    text: "text-adaptive-violet-600-400",
  };
}

export function issueActor(person: IssueAssigneeCandidate | null | undefined) {
  return person ? { login: person.login, name: null, avatarUrl: person.avatarUrl ?? null } : null;
}

export interface IssueHost {
  readonly id: string;
  readonly label: string;
  readonly isReady: boolean;
  readonly mayWrite: boolean;
}

let shownHosts: readonly IssueHost[] = [];

function issueHosts() {
  shownHosts = keepEqual(
    solus.registry
      .hosts()
      .map((host) => ({
        id: host.id,
        label: solus.connections.nameOf(host.id) ?? host.label,
        isReady: solus.connections.state(host.id)?.readiness === "ready",
        mayWrite: solus.connections.may(host.id, "host.use"),
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    shownHosts,
  );
  return shownHosts;
}

function subscribeHosts(listener: () => void) {
  const stops = [
    solus.registry.changes.subscribe(listener),
    solus.connections.changes.subscribe(listener),
  ];
  return () => stops.forEach((stop) => stop());
}

export function useIssueHosts() {
  return useSyncExternalStore(subscribeHosts, issueHosts, issueHosts);
}

export function useHostConnected(hostId: string) {
  return useListened(
    solus.connections.changes,
    () => solus.connections.state(hostId)?.readiness === "ready",
  );
}

export function useIssueAccess(hostId: string, view: IssueView | null) {
  const messages = useMessages();
  const isConnected = useHostConnected(hostId);
  const mayWrite = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.use"),
  );
  if (!view) return null;
  const access = issueAccess(view, isConnected && mayWrite);
  return {
    access,
    blocked: !isConnected
      ? messages(msg("Reconnect to make changes."))
      : !mayWrite
        ? messages(WRITE_REFUSED)
        : !access.isWritable
          ? messages(
              msg("This issue is outside every project's own scope, so it is read-only here."),
            )
          : null,
  };
}

export function useIssueFolderPath(
  hostId: string,
  task: Pick<IssueSummary, "providerId" | "url"> | null,
) {
  const repositoryKey = (task && repositoryOfIssue(task)?.key) ?? null;
  return useListened(solus.threads.changes, () =>
    repositoryKey === null
      ? null
      : (solus.threads
          .folders()
          .find(
            (entry) =>
              entry.hostId === hostId && entry.folder.repositoryKey?.toLowerCase() === repositoryKey,
          )?.folder.path ?? null),
  );
}

export function issueCommandError(error: unknown, resolve: MessageResolver = m) {
  if (isIssueWriteRefused(error)) return resolve(WRITE_REFUSED);
  return errorDisplayMessage(error, resolve) ?? resolve(msg("The tracker refused it."));
}

export function IssueLabelPill({ name }: { readonly name: string }) {
  return (
    <View className="max-w-full flex-row items-center gap-1.5 rounded-2xl bg-grouped-card px-3 py-1">
      <Text textRole="caption" className="shrink text-foreground-muted" numberOfLines={1}>
        {name}
      </Text>
    </View>
  );
}
